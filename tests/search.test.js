import { expect, test } from "bun:test";
import { resolveSearchDestination } from "../src/lib/search.js";
import catalog from "../src/data/bangs.json";
import { compactCatalog, createBangResolver, editedBang } from "../src/lib/bangs.js";

const { resolveBang, suggestBangs } = createBangResolver(catalog);

test("finds the bang being edited, including the rest of the alias after the caret", () => {
  expect(editedBang("!", 1)).toEqual({ prefix: "", start: 0, end: 1 });
  expect(editedBang("!gh  !YOu music", 8)).toEqual({ prefix: "YO", start: 5, end: 9 });
  expect(editedBang("music !yt", 9)).toEqual({ prefix: "yt", start: 6, end: 9 });

  expect(editedBang("wow!yo", 6)).toBeNull();
  expect(editedBang("!yo music", 4)).toBeNull();
  expect(editedBang("music !yo", 6)).toBeNull();
  expect(editedBang("https://example.com/!yo", 23)).toBeNull();
});

test("suggestions rank the exact alias first, then shortest prefixes in catalog order", () => {
  const { suggestBangs: suggest } = createBangResolver([
    { s: "Other", ts: ["xy", "yellow"], u: "https://other.example/?q={searchTerms}" },
    { s: "First", ts: ["yabc", "yz", "Y"], u: "https://first.example/?q={searchTerms}" },
    { s: "Second", ts: ["ya", "Yz", "yac"], u: "https://second.example/?q={searchTerms}" },
  ]);

  const matches = suggest("Y");

  expect(matches.map(({ alias }) => alias)).toEqual(["y", "yz", "ya", "yac", "yabc"]);
  expect(matches[1]).toEqual({
    alias: "yz",
    service: "First",
    siteOrigin: "https://first.example",
  });
  expect(suggest("y")).toEqual(matches);
  expect(suggest("other")).toEqual([]);
});

test("bundled suggestions include YouTube for !yo and omit query-derived icon origins", () => {
  expect(suggestBangs("")).toHaveLength(5);

  expect(suggestBangs("yo").slice(0, 2)).toMatchObject([
    { alias: "yo", service: "YoChicago" },
    { alias: "you", service: "YouTube", siteOrigin: "https://www.youtube.com" },
  ]);

  expect(suggestBangs("rtfd")[0].siteOrigin).toBe("");

  expect(suggestBangs("unknown-bang-8294")).toEqual([]);
});

test("service icons use only a recognized site origin, never query terms", () => {
  expect(resolveBang("!yt private query").siteOrigin).toBe("https://www.youtube.com");
  expect(resolveBang("private query !YouTube").siteOrigin).toBe("https://www.youtube.com");
  expect(resolveBang("!gh private query").siteOrigin).toBe("https://github.com");
  expect(resolveBang("!unknown-bang-8294 query")).toBeNull();
  expect(resolveBang("plain query")).toBeNull();
  expect(resolveBang("!rtfd private-query").siteOrigin).toBe("");
});

test("resolves YouTube bangs locally at the start, middle, or end", async () => {
  for (const input of [
    "!yt quiet music",
    "quiet !yt music",
    "quiet music !yt",
    "  !YT quiet music  ",
  ]) {
    expect(await resolveSearchDestination(input)).toMatchObject({
      url: "https://www.youtube.com/results?search_query=quiet+music",
      service: "YouTube",
    });
  }
});

test("uses catalog aliases and safely encodes search terms", async () => {
  const result = await resolveSearchDestination("!youtube cats & dogs #日本語 + 100%");
  const url = new URL(result.url);

  expect(url.hostname).toBe("www.youtube.com");
  expect([...url.searchParams]).toEqual([["search_query", "cats & dogs #日本語 + 100%"]]);
  expect(url.hash).toBe("");

  const wikipedia = new URL((await resolveSearchDestination("!w café / tea")).url);
  expect(wikipedia.hostname).toContain("wikipedia.org");
  expect(wikipedia.searchParams.get("search")).toBe("café / tea");
});

test("catalog format flags preserve raw paths and the required space encoding", () => {
  expect(resolveBang("!ghr imputnet/helium").url).toBe("https://github.com/imputnet/helium");
  expect(resolveBang("!ghr owner/$&").url).toBe("https://github.com/owner/$&");
  expect(resolveBang("!ia https://example.com/a?b=c").url).toBe(
    "https://web.archive.org/web/*/https://example.com/a?b=c",
  );
  expect(resolveBang("!cu css grid").url).toBe("https://caniuse.com/?search=css%20grid");
  expect(resolveBang("!sgdb half life").url).toBe(
    "https://www.steamgriddb.com/search/grids?term=half+life",
  );
});

test("bare bangs follow the catalog's home-page or search-page behavior", () => {
  expect(resolveBang("!yt").url).toBe("https://www.youtube.com/");
  expect(resolveBang("!gh").url).toBe("https://github.com/");
  expect(resolveBang("!hypestat").url).toBe("https://hypestat.com/");
  expect(resolveBang("!hn").url).toBe("https://hn.algolia.com/?q=");
  expect(resolveBang("!zig").url).toBe("https://ziglang.org/documentation/master/std/#?");
});

test("unknown bangs, punctuation and ordinary searches keep the default provider", async () => {
  for (const query of [
    "!not-a-real-bang-8294 cats",
    "hello!",
    "wow!yt music",
    "!",
    "quiet music",
    "!unknown-bang-8294 !yt cats",
  ]) {
    expect(await resolveSearchDestination(query)).toEqual({ query });
  }

  expect(await resolveSearchDestination("  ")).toEqual({ query: "" });
  expect(await resolveSearchDestination("https://example.com/!yt?q=hello")).toEqual({
    url: "https://example.com/!yt?q=hello",
  });
});

test("hostname bangs navigate valid names and fall back for invalid names", async () => {
  expect(await resolveSearchDestination("!rtfd example")).toMatchObject({
    url: "https://example.rtfd.io/",
    service: "Read the Docs",
    siteOrigin: "",
  });

  for (const query of ["!rtfd", "!rtfd two words", "!rtfd .", "!dauser", "!wpblog"]) {
    expect(await resolveSearchDestination(query)).toEqual({ query });
  }
});

test("bundled entries retain valid names, aliases, formats and safe destinations", () => {
  const aliases = new Set();

  for (const { s, ts, u, f } of catalog) {
    expect(typeof s).toBe("string");
    expect(s.trim()).not.toBe("");
    expect(ts.length).toBeGreaterThan(0);
    expect(u).toContain("{searchTerms}");

    if (f !== undefined) {
      expect(Number.isInteger(f) && f >= 0 && f <= 15).toBe(true);
    }

    for (const trigger of ts) {
      expect(trigger).toMatch(/^\S+$/u);
      expect(aliases.has(trigger.toLowerCase())).toBe(false);
      aliases.add(trigger.toLowerCase());
    }

    const destination = resolveBang(`!${ts[0]} example`);
    expect(destination?.service).toBe(s);

    const url = new URL(destination.url);
    expect(["https:", "http:"]).toContain(url.protocol);
    expect(url.username).toBe("");
    expect(url.password).toBe("");
  }
});

test("the compact catalog keeps every field the resolver reads", () => {
  const compact = compactCatalog(catalog);
  const { resolveBang: resolveCompact } = createBangResolver(compact);

  expect(
    compact.every((entry) =>
      Object.keys(entry).every((key) => ["s", "ts", "u", "f"].includes(key)),
    ),
  ).toBe(true);

  for (const { ts } of catalog) {
    expect(resolveCompact(`!${ts[0]} example`)).toEqual(resolveBang(`!${ts[0]} example`));
  }
});
