import { createServer, type Server } from "node:http";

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

/**
 * Serves the fixture page on loopback for the whole run. Only the test-only e2e backend is allowed to
 * fetch it: the real app refuses loopback addresses, which another test relies on.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const port = Number(process.env.STUDIOLO_FIXTURE_PORT);
  const server: Server = createServer((request, response) => {
    if (request.url === "/article") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(FIXTURE_HTML);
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
  };
}
