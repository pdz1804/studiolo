import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";

/** The page the capture e2e test asks the app to fetch. Plain article markup, Vietnamese text. */
export const FIXTURE_TITLE = "Chợ Bến Thành lúc sáng sớm";
const FIXTURE_HTML = `<!doctype html><html lang="vi"><head><meta charset="utf-8">
<title>${FIXTURE_TITLE}</title><meta name="author" content="Minh Châu"></head><body>
<nav><a href="/">Trang chủ</a></nav>
<article><h1>${FIXTURE_TITLE}</h1>
<p>Chợ Bến Thành mở cửa từ rất sớm. Những gánh hàng rong xếp hàng dài trước cổng chính, và mùi
cà phê phin lan khắp các con hẻm nhỏ xung quanh khu chợ.</p>
<p>Người bán hàng quen mặt khách quen. Họ nhớ tên, nhớ khẩu vị, và luôn giữ lại phần ngon nhất
cho những ai đến mua vào lúc trời còn chưa sáng hẳn.</p>
<p>Đi chợ buổi sáng là cách nhanh nhất để nghe tiếng Sài Gòn thật sự: nhanh, thân mật và đầy
những câu đùa quen thuộc giữa người mua và người bán.</p></article>
<footer>Bản quyền thuộc về nhóm Sài Gòn Ký.</footer></body></html>`;

/** Same kind of page, but the scripted model fails the first time it reads it (see e2e_server.py). */
export const FAIL_ONCE_TITLE = "Cà phê phin buổi sáng";
const failOnceHtml = (key: string) =>
  FIXTURE_HTML.replaceAll(FIXTURE_TITLE, FAIL_ONCE_TITLE).replace(
    "</article>",
    `<p>Ghi chú của người biên tập: FAIL-ONCE-MARKER:${key} được đặt ở đây cho bài kiểm tra tự động.</p></article>`,
  );

/**
 * Serves the fixture pages on loopback for the whole run. Only the test-only e2e backend is allowed to
 * fetch them: the real app refuses loopback addresses, which another test relies on.
 *
 * `/flaky?key=K` answers 503 the first time it is asked for key K and the article afterwards, and
 * `/fail-once?key=K` makes the scripted model fail the first draft for key K. A test passes a key that
 * is unique per attempt, so a CI retry sees fail-then-succeed again instead of the state left behind.
 */
const flakyHits = new Map<string, number>();

/** Fails the run when a server logged an error no test caused, even if every screen looked right. */
function failOnServerErrors(): void {
  const homes = [
    process.env.STUDIOLO_E2E_HOME,
    process.env.STUDIOLO_E2E_CAPTURE_HOME,
    process.env.STUDIOLO_E2E_FIRST_RUN_HOME,
  ];
  const files = homes.map((home) => join(home ?? "", "server-errors.log")).filter(existsSync);
  if (files.length === 0) return;
  const errors = files.map((file) => readFileSync(file, "utf8")).join("\n");
  throw new Error(`The server logged an error that no test causes on purpose:\n${errors}`);
}

/** Marks the guide dismissed on a shared test server, as an install the owner already skipped it on. */
async function dismissFirstRunGuide(port: number, home: string): Promise<void> {
  const token = readFileSync(join(home, "session.token"), "utf8").trim();
  const res = await fetch(`http://127.0.0.1:${port}/api/actions/settings.first_run.set`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ status: "dismissed" }),
  });
  if (!res.ok) {
    throw new Error(`Could not dismiss the first-run guide on port ${port}: ${res.status}`);
  }
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  await dismissFirstRunGuide(
    Number(process.env.STUDIOLO_API_PORT),
    process.env.STUDIOLO_E2E_HOME ?? "",
  );
  await dismissFirstRunGuide(
    Number(process.env.STUDIOLO_CAPTURE_PORT),
    process.env.STUDIOLO_E2E_CAPTURE_HOME ?? "",
  );
  const port = Number(process.env.STUDIOLO_FIXTURE_PORT);
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.local");
    const key = url.searchParams.get("key") ?? "";
    if (url.pathname === "/article") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(FIXTURE_HTML);
    } else if (url.pathname === "/flaky") {
      const hits = (flakyHits.get(key) ?? 0) + 1;
      flakyHits.set(key, hits);
      if (hits === 1) {
        response.writeHead(503).end();
      } else {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end(FIXTURE_HTML);
      }
    } else if (url.pathname === "/fail-once") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(failOnceHtml(key.replace(/\W/g, "")));
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    failOnServerErrors();
  };
}
