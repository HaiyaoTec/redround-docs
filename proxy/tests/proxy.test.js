import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { gzipSync, brotliCompressSync } from "node:zlib";
import { documentationPages, languagePages } from "../src/languages.js";
import { createRuntime, TestResponse } from "../testing/runtime.js";

const languages = ["en", "fr", "ja", "de", "pt", "es", "it", "tr", "zh", "zh-Hant"];
const ORIGIN = "https://redround.com";
const attributes = (tag) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const links = (html) => [...html.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => attributes(tag));
const htmlFor = (path, head = "") => `<!doctype html><html lang="en"><head><link rel="canonical" href="${ORIGIN}${path}"><meta name="robots" content="noindex">${head}</head><body><h1>RedRound</h1><p>Published documentation &amp; evidence.</p><script>const template = '<html lang="en">';</script></body></html>`;

async function withRuntime(options, run) {
  const runtime = await createRuntime(options);
  try { return await run(runtime); } finally { await runtime.dispose(); }
}

test("380 canonical pages form 38 complete, reciprocal language groups", () => {
  assert.equal(documentationPages.size, 380);
  const groups = new Set();
  const counts = {};
  for (const [path, metadata] of documentationPages) {
    counts[metadata.language] = (counts[metadata.language] ?? 0) + 1;
    assert.deepEqual(metadata.alternates.map((n) => n.language), [...languages, "x-default"]);
    assert.equal(metadata.alternates.find((n) => n.language === metadata.language).href, ORIGIN + path);
    const english = metadata.alternates.find((n) => n.language === "en").href;
    assert.equal(metadata.alternates.at(-1).href, english);
    groups.add(english);
    for (const alternate of metadata.alternates) {
      const targetPath = new URL(alternate.href).pathname;
      assert.deepEqual(documentationPages.get(targetPath).alternates, metadata.alternates);
      if (alternate.language !== "x-default") assert.equal(documentationPages.get(targetPath).language, alternate.language);
    }
  }
  assert.equal(groups.size, 38);
  assert.deepEqual(counts, Object.fromEntries(languages.map((code) => [code, 38])));
  assert.equal(documentationPages.get("/docs").alternates.at(-1).href, ORIGIN + "/docs");
  assert.equal(documentationPages.get("/docs/zh-hant/verification").language, "zh-Hant");
  assert(!documentationPages.has("/docs/verification/index"));
  assert(!documentationPages.has("/docs/zh-hant/index"));
  assert(!documentationPages.has("/docs/en"));
});

test("navigation changes cannot invent absent translations or unsafe canonical paths", () => {
  const config = { navigation: { languages: [
    { language: "en", groups: [{ pages: ["index", "guide"] }] },
    { language: "fr", groups: [{ pages: ["fr/index"] }] },
  ] } };
  const manifest = languagePages(config);
  assert.equal(manifest.size, 3);
  assert.deepEqual(manifest.get("/docs/guide").alternates.map((n) => n.language), ["en", "x-default"]);
  for (const slug of ["/external", "../guide", "https://example.com", "fr//guide", "fr/<tag>", "fr/%2e%2e/guide", "fr/guide/"]) {
    assert.throws(() => languagePages({ navigation: { languages: [{ language: "fr", pages: [slug] }] } }));
  }
  assert.throws(() => languagePages({ navigation: { languages: [{ language: "fr", pages: ["de/guide"] }] } }));
});

test("native HTMLRewriter corrects all 380 raw responses, including all 38 Traditional Chinese pages", async () => {
  await withRuntime({ outboundService: (request) => new TestResponse(htmlFor(new URL(request.url).pathname), {
    headers: { "Content-Type": "text/html; charset=utf-8", ETag: '"upstream"', "Content-Length": String(Buffer.byteLength(htmlFor(new URL(request.url).pathname))) },
  }) }, async (runtime) => {
    const entries = [...documentationPages];let cursor = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (cursor < entries.length) {
        const [path, metadata] = entries[cursor++];
        const response = await runtime.dispatchFetch(ORIGIN + path);
        const html = await response.text();
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
        assert.equal(response.headers.get("ETag"), null);
        assert.equal(response.headers.get("Content-Length"), null);
        assert(html.includes(`<html lang="${metadata.language}">`), path);
        const found = links(html);
        assert.deepEqual(found.filter((n) => n.hreflang).map((n) => ({ language: n.hreflang, href: n.href })), metadata.alternates, path);
        assert.equal(found.find((n) => n.rel === "canonical").href, ORIGIN + path);
        assert(html.includes('<meta name="robots" content="noindex">'));
        assert(html.includes("<p>Published documentation &amp; evidence.</p>"));
        assert(html.includes(`const template = '<html lang="en">';`));
      }
    }));
  });
});

test("stale alternates are replaced, Markdown discovery and page content are preserved", async () => {
  const extra = `<link href='https://old.example/' HREFLANG='en' rel='alternate'><link rel="alternate" type="text/markdown" href="/docs/zh-hant.md"><link rel="stylesheet" href="/docs/style.css">`;
  await withRuntime({ outboundService: () => new TestResponse(htmlFor("/docs/zh-hant", extra), { headers: { "Content-Type": "text/html" } }) }, async (runtime) => {
    const html = await (await runtime.dispatchFetch(ORIGIN + "/docs/zh-hant")).text();
    assert(!html.includes("old.example"));
    assert.equal(links(html).filter((n) => n.hreflang).length, 11);
    assert(html.includes('type="text/markdown" href="/docs/zh-hant.md"'));
    assert(html.includes('rel="stylesheet" href="/docs/style.css"'));
  });
});

test("proxy preserves method, body, query, host forwarding and filters only main-site cookies", async () => {
  let seen;
  await withRuntime({ outboundService: async (request) => {
    seen = { url: request.url, method: request.method, body: await request.text(), headers: Object.fromEntries(request.headers) };
    return new TestResponse('{"ok":true}', { headers: { "Content-Type": "application/json" } });
  } }, async (runtime) => {
    const response = await runtime.dispatchFetch(ORIGIN + "/_mintlify/api/search?q=scope", {
      method: "POST", body: "search-body", headers: { Cookie: "rr.session=secret; __Secure-rr.auth=secret; rr_locale=zh; mintlify_preferred_locale=zh-Hant; anonymous=ok" },
    });
    assert.equal(await response.text(), '{"ok":true}');
    assert.equal(seen.url, "https://red-round.mintlify.site/_mintlify/api/search?q=scope");
    assert.equal(seen.method, "POST");assert.equal(seen.body, "search-body");
    assert.equal(seen.headers.cookie, "mintlify_preferred_locale=zh-Hant; anonymous=ok");
    assert.equal(seen.headers["x-forwarded-host"], "redround.com");
    assert.equal(seen.headers["x-forwarded-proto"], "https");
  });
});

test("HTML fetch does not reuse unannotated upstream validators and requests an identity body", async () => {
  let seen;
  await withRuntime({ outboundService: (request) => {
    seen = request.headers;
    return new TestResponse(htmlFor("/docs/zh-hant"), { headers: { "Content-Type": "text/html" } });
  } }, async (runtime) => {
    await (await runtime.dispatchFetch(ORIGIN + "/docs/zh-hant", { headers: {
      "If-None-Match": '"old-body"', "If-Modified-Since": "Mon, 01 Dec 2026 00:00:00 GMT", "Accept-Encoding": "gzip, br",
    } })).text();
    assert.equal(seen.get("Accept-Encoding"), "identity");
    assert.equal(seen.get("If-None-Match"), null);
    assert.equal(seen.get("If-Modified-Since"), null);
  });
});

test("native gzip and Brotli HTML retain valid metadata after Workers decoding", async () => {
  for (const [encoding, compress] of [["gzip", gzipSync], ["br", brotliCompressSync]]) {
    const bytes = [...compress(htmlFor("/docs/zh-hant"))];
    // A Worker fixture sends exact encoded bytes; the Node service bridge re-encodes bodies.
    const upstreamScript = `export default { fetch() { return new Response(new Uint8Array(${JSON.stringify(bytes)}), {
      headers: { "Content-Type": "text/html", "Content-Encoding": "${encoding}" }, encodeBody: "manual",
    }); } };`;
    await withRuntime({ upstreamScript }, async (runtime) => {
      const response = await runtime.dispatchFetch(ORIGIN + "/docs/zh-hant");
      const html = await response.text();
      assert(html.includes('<html lang="zh-Hant">'), encoding);
      assert.equal(links(html).filter((n) => n.hreflang).length, 11);
    });
  }
});

test("HEAD, POST, non-HTML payloads, unknown pages and non-200 statuses keep their bodies", async () => {
  const cases = [
    { path: "/docs/zh-hant", method: "HEAD", body: null, type: "text/html", status: 200 },
    { path: "/docs/zh-hant", method: "POST", body: "post-result", type: "text/html", status: 200 },
    { path: "/docs/zh-hant", body: "RSC data", type: "text/x-component", status: 200 },
    { path: "/docs/zh-hant", body: '{"lang":"en"}', type: "application/json", status: 200 },
    { path: "/docs/missing", body: "missing", type: "text/html", status: 404 },
    { path: "/docs/zh-hant", body: "redirect", type: "text/html", status: 302 },
    { path: "/docs/zh-hant", body: null, type: "text/html", status: 304 },
    { path: "/docs/zh-hant", body: "partial html", type: "text/html", status: 206 },
    { path: "/docs/_mintlify/assets/app.css", body: ".x{color:red}", type: "text/css", status: 200 },
  ];
  let current;
  await withRuntime({ outboundService: () => new TestResponse(current.body, { status: current.status,
    headers: { "Content-Type": current.type, ETag: '"unchanged"', ...(current.status === 302 ? { Location: "/docs" } : {}) },
  }) }, async (runtime) => {
    for (current of cases) {
      const response = await runtime.dispatchFetch(ORIGIN + current.path, { method: current.method ?? "GET", redirect: "manual" });
      assert.equal(response.status, current.status);
      assert.equal(await response.text(), current.body ?? "");
      assert.equal(response.headers.get("ETag"), '"unchanged"');
      assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
    }
  });
});

test("generated sitemap, robots and Markdown retain canonical host rewriting", async () => {
  const xml = '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://red-round.mintlify.dev/docs/zh-hant</loc></url></urlset>';
  await withRuntime({ outboundService: (request) => new TestResponse(new URL(request.url).pathname.endsWith("sitemap.xml") ? xml : "https://red-round.mintlify.site/docs/zh-hant", { headers: { "Content-Type": "application/xml", ETag: '"before"' } }) }, async (runtime) => {
    const response = await runtime.dispatchFetch(ORIGIN + "/docs/sitemap.xml");
    assert.equal(await response.text(), xml.replace("https://red-round.mintlify.dev", ORIGIN));
    assert.equal(response.headers.get("ETag"), null);
    for (const path of ["/docs/robots.txt", "/docs/llms.txt", "/docs/llms-full.txt", "/docs/zh-hant/core-concepts.md"]) {
      assert.equal(await (await runtime.dispatchFetch(ORIGIN + path)).text(), ORIGIN + "/docs/zh-hant");
    }
  });
});

test("non-documentation routes pass through unchanged", async () => {
  let seen;
  await withRuntime({ outboundService: (request) => {
    seen = request;
    return new TestResponse("main site", { headers: { ETag: '"main-site"' } });
  } }, async (runtime) => {
    const response = await runtime.dispatchFetch(ORIGIN + "/docs-other?x=1", { headers: { Cookie: "rr_locale=zh" } });
    assert.equal(await response.text(), "main site");
    assert.equal(seen.url, ORIGIN + "/docs-other?x=1");
    assert.equal(seen.headers.get("Cookie"), "rr_locale=zh");
    assert.equal(response.headers.get("X-Robots-Tag"), null);
  });
});

test("approved indexing configuration retains upstream noindex exclusions", async () => {
  const config = fs.readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  assert(config.includes('"ALLOW_INDEXING": "true"'));
  const docs = JSON.parse(fs.readFileSync(new URL("../../docs.json", import.meta.url), "utf8"));
  assert.equal(docs.seo.metatags.robots, undefined);
  await withRuntime({ bindings: { ALLOW_INDEXING: "true" }, outboundService: () => new TestResponse(htmlFor("/docs/zh-hant"), {
    headers: { "Content-Type": "text/html", "X-Robots-Tag": "noindex, nofollow" },
  }) }, async (runtime) => {
    const response = await runtime.dispatchFetch(ORIGIN + "/docs/zh-hant");
    assert.equal(response.headers.get("X-Robots-Tag"), "noindex, nofollow");
    assert((await response.text()).includes('<html lang="zh-Hant">'));
  });
});


test("public HTML can be indexed while the proxy switch can still disable indexing", async () => {
  const html = htmlFor("/docs/zh-hant").replace('<meta name="robots" content="noindex">', "");
  for (const enabled of ["true", "false"]) {
    await withRuntime({ bindings: { ALLOW_INDEXING: enabled }, outboundService: () => new TestResponse(html, {
      headers: { "Content-Type": "text/html" },
    }) }, async (runtime) => {
      const response = await runtime.dispatchFetch(ORIGIN + "/docs/zh-hant");
      const body = await response.text();
      assert.equal(response.headers.get("X-Robots-Tag"), enabled === "true" ? null : "noindex");
      assert(!body.includes('name="robots" content="noindex"'));
      assert(body.includes('<html lang="zh-Hant">'));
      assert.equal(links(body).filter((n) => n.hreflang).length, 11);
    });
  }
});
