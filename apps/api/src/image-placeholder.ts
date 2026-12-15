import type { ChatMessage, ContentPart } from "./openrouter-call";

/** Width and height from a base64 JPEG's start-of-frame marker. Reads only the first few KB, not the whole image. */
export function jpegSize(base64: string): { width: number; height: number } | null {
  const bytes = Uint8Array.from(atob(base64.slice(0, 32_768)), (c) => c.charCodeAt(0));
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8] };
    }
    i += 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
  }
  return null;
}

const DATA_URL = /^data:image\/(\w+);base64,/;

/** Replaces every image with a text placeholder like `[image: first-screen 1440×900 jpeg, 182 KB]` so llm_calls stays small. */
export function imagePlaceholders(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) => {
    if (typeof m.content === "string") return m;
    let label = "image";
    const content = m.content.map((part): ContentPart => {
      if (part.type === "text") {
        label = part.text.trim().replace(/\s+/g, "-");
        return part;
      }
      const url = part.image_url.url;
      const match = DATA_URL.exec(url);
      if (!match) return part;
      const data = url.slice(match[0].length);
      const kb = Math.round((data.length * 3) / 4 / 1024);
      const size = match[1] === "jpeg" ? jpegSize(data) : null;
      const dims = size ? ` ${size.width}×${size.height}` : "";
      return { type: "image_url", image_url: { url: `[image: ${label}${dims} ${match[1]}, ${kb} KB]` } };
    });
    return { ...m, content };
  });
}
