import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadChatFile } from "./actions";

afterEach(() => vi.unstubAllGlobals());

/** An XMLHttpRequest that reports half the file sent, then answers as told. */
function answerWith(status: number, body: string | null) {
  const sent: { url?: string } = {};
  class FakeRequest {
    status = 0;
    responseText = "";
    upload: { onprogress?: (event: unknown) => void } = {};
    onload?: () => void;
    onerror?: () => void;
    open(_method: string, url: string) {
      sent.url = url;
    }
    setRequestHeader() {}
    send() {
      this.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 });
      if (body === null) return this.onerror?.();
      this.status = status;
      this.responseText = body;
      this.onload?.();
    }
  }
  vi.stubGlobal("XMLHttpRequest", FakeRequest);
  return sent;
}

const file = new File(["x"], "a b.txt");

describe("uploadChatFile", () => {
  it("sends the name in the address and reports progress", async () => {
    const sent = answerWith(201, '{"id":"f-1"}');
    const progress = vi.fn();
    await expect(uploadChatFile("t-1", file, progress)).resolves.toEqual({ id: "f-1" });
    expect(sent.url).toBe("/api/chat/t-1/files?name=a%20b.txt");
    expect(progress).toHaveBeenCalledWith(50);
  });

  it("throws the server's reason, or a plain fault when there is none", async () => {
    answerWith(422, '{"code":"invalid_input","detail":"the file is empty","status":422}');
    await expect(uploadChatFile("t-1", file)).rejects.toMatchObject({
      message: "the file is empty",
    });
    answerWith(502, "Bad gateway");
    await expect(uploadChatFile("t-1", file)).rejects.toMatchObject({ code: "unknown" });
    answerWith(0, null);
    await expect(uploadChatFile("t-1", file)).rejects.toMatchObject({ code: "network" });
  });
});
