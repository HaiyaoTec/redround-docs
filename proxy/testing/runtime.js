import { build } from "esbuild";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
export { Response as TestResponse };

export async function createRuntime({ outboundService, bindings = {}, inspect = false, upstreamScript }) {
  const inspection = `
    const data = { status: response.status, language: [], canonical: [], alternates: [], robots: [],
      h1: 0, xRobotsTag: response.headers.get("X-Robots-Tag") };
    const rewriter = new HTMLRewriter()
      .on("html", { element(e) { data.language.push(e.getAttribute("lang")); } })
      .on("head link", { element(e) {
        const rel = (e.getAttribute("rel") || "").toLowerCase().split(/\\s+/);
        if (rel.includes("canonical")) data.canonical.push(e.getAttribute("href"));
        if (e.hasAttribute("hreflang")) data.alternates.push({ language: e.getAttribute("hreflang"), href: e.getAttribute("href") });
      } })
      .on('head meta[name="robots"]', { element(e) { data.robots.push(e.getAttribute("content")); } })
      .on("h1", { element() { data.h1++; } });
    await rewriter.transform(response).text();
    return Response.json(data);
  `;
  const bundle = await build({
    stdin: {
      contents: `import proxy from "./src/index.js";
        export default { async fetch(request, env) {
          const response = await proxy.fetch(request, env);
          ${inspect ? inspection : "return response;"}
        } };`,
      resolveDir: root,
      sourcefile: "metadata-test-entry.js",
    },
    bundle: true, format: "esm", platform: "browser", target: "es2022", write: false,
  });
  const worker = {
    modules: true, script: bundle.outputFiles[0].text,
    compatibilityDate: "2026-10-12",
    bindings: { MINTLIFY_HOST: "red-round.mintlify.site", ALLOW_INDEXING: "false", ...bindings },
    outboundService: upstreamScript ? "upstream" : outboundService,
  };
  return new Miniflare(convertV4MiniflareOptions(upstreamScript ? {
    cf: false,
    workers: [
      { ...worker, name: "proxy" },
      { name: "upstream", modules: true, script: upstreamScript, compatibilityDate: "2026-10-12" },
    ],
  } : { ...worker, cf: false }));
}
