import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { documentationPages } from "../src/languages.js";
import { createRuntime, TestResponse } from "../testing/runtime.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const argument = (name, fallback) => {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
};
const source = new URL(argument("--source", "https://redround.com"));
assert(["http:", "https:"].includes(source.protocol));
assert.equal(source.pathname, "/", "--source must be an origin");
const output = path.resolve(root, argument("--output", ".wrangler/language-metadata/verification.json"));
const expectedUrls = [...documentationPages.keys()].map((p) => "https://redround.com" + p);
const startedAt = new Date().toISOString();
const issues = [], checks = [];

// Fetch public, already-published HTML as input; the new Worker runs only on this computer.
const runtime = await createRuntime({
  inspect: true,
  outboundService: async (request) => {
    const upstream = new URL(request.url);
    assert.equal(upstream.hostname, "red-round.mintlify.site");
    const response = await fetch(new URL(upstream.pathname + upstream.search, source), {
      redirect: "manual", signal: AbortSignal.timeout(30000),
      headers: { Accept: "text/html", "Accept-Encoding": "identity", "User-Agent": "RedRound-Language-Metadata-Validation" },
    });
    // Node fetch decodes transport compression; do not pass stale encoding metadata to workerd.
    const headers = new Headers(response.headers);
    headers.delete("Content-Encoding");headers.delete("Content-Length");
    return new TestResponse(await response.arrayBuffer(), { status: response.status, headers });
  },
});
try {
  let cursor = 0;
  const entries = [...documentationPages];
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (cursor < entries.length) {
      const [pathname, metadata] = entries[cursor++];
      try {
        const response = await runtime.dispatchFetch("https://redround.com" + pathname);
        const actual = await response.json();
        assert.equal(actual.status, 200);
        assert.deepEqual(actual.language, [metadata.language]);
        assert.deepEqual(actual.canonical, ["https://redround.com" + pathname]);
        assert.equal(actual.h1, 1);
        assert.equal(actual.alternates.length, 11);
        assert.deepEqual(actual.alternates, metadata.alternates);
        assert.equal(new Set(actual.alternates.map((n) => n.language)).size, 11);
        assert.equal(actual.xRobotsTag, "noindex");
        assert(actual.robots.some((value) => /\bnoindex\b/i.test(value)));
        checks.push({ path: pathname, ...actual });
      } catch (error) {
        issues.push({ path: pathname, error: error.message });
      }
    }
  }));
} finally {
  await runtime.dispose();
}

let sitemap;
try {
  const response = await fetch(new URL("/docs/sitemap.xml", source), { signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, 200);
  const xml = await response.text();
  // The standard XML parser verifies namespaces and well-formedness as well as the canonical set.
  const parsed = JSON.parse(execFileSync("python3", ["-c", `
import json,sys,xml.etree.ElementTree as E
root=E.fromstring(sys.stdin.read())
assert root.tag=='{http://www.sitemaps.org/schemas/sitemap/0.9}urlset',root.tag
ns={'s':'http://www.sitemaps.org/schemas/sitemap/0.9'}
urls=[n.find('s:loc',ns).text for n in root.findall('s:url',ns)]
print(json.dumps({'urls':urls,'root':root.tag}))
`], { input: xml, encoding: "utf8" }));
  assert.equal(parsed.urls.length, 380);
  assert.equal(new Set(parsed.urls).size, 380);
  assert.deepEqual([...parsed.urls].sort(), [...expectedUrls].sort());
  sitemap = { status: response.status, xmlWellFormed: true, urls: parsed.urls.length, uniqueUrls: new Set(parsed.urls).size, canonicalSetMatches: true };
} catch (error) {
  issues.push({ path: "/docs/sitemap.xml", error: error.message });
}

const report = {
  scope: "Local Workers runtime with current published HTML as input; proxy not deployed",
  source: source.origin, startedAt, completedAt: new Date().toISOString(),
  baseCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  sourceHashes: Object.fromEntries(["src/index.js", "src/languages.js"].map((file) => [file,
    execFileSync("git", ["hash-object", file], { cwd: root, encoding: "utf8" }).trim()])),
  pages: documentationPages.size, passed: checks.length,
  languages: Object.fromEntries([...new Set(checks.map((n) => n.language[0]))].map((language) => [language, checks.filter((n) => n.language[0] === language).length])),
  alternatesPerPage: 11, sitemap, issues, checks,
};
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ ...report, checks: undefined, sourceHashes: undefined, output }, null, 2));
if (issues.length) process.exitCode = 1;
