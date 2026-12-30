import { defaults } from "./model.js";

const flags = { openBasePath: 1, encodeQuery: 4, spaceToPlus: 8 };
const defaultFormat = flags.openBasePath | flags.encodeQuery | flags.spaceToPlus;

// Keep only the fields the resolver reads: service name, aliases, URL template and format flags.
export function compactCatalog(entries) {
  return entries.map(({ s, ts, u, f }) => (f === undefined ? { s, ts, u } : { s, ts, u, f }));
}

// Match up to the caret, but replace the whole token, including any suffix to its right.
export function editedBang(value, caret) {
  const match = /(?:^|\s)!(\S*)$/u.exec(value.slice(0, caret));

  if (!match) {
    return null;
  }

  const prefix = match[1];
  const suffix = /^\S*/u.exec(value.slice(caret))[0];

  return { prefix, start: caret - prefix.length - 1, end: caret + suffix.length };
}

export function createBangResolver(catalog) {
  const bangs = new Map();
  let aliases;

  for (const entry of catalog) {
    for (const trigger of entry.ts) {
      if (!bangs.has(trigger.toLowerCase())) {
        bangs.set(trigger.toLowerCase(), entry);
      }
    }
  }

  function resolveBang(text) {
    const match = /(?:^|\s)!(\S+)/u.exec(text);
    const entry = match && bangs.get(match[1].toLowerCase());

    if (!entry) {
      return null;
    }

    const query = [
      text.slice(0, match.index).trim(),
      text.slice(match.index + match[0].length).trim(),
    ]
      .filter(Boolean)
      .join(" ");

    try {
      const template = new URL(entry.u);
      const dynamicHost = template.hostname.toLowerCase().includes("{searchterms}");

      if (dynamicHost && !query) {
        return null;
      }

      const format = entry.f ?? defaultFormat;
      let terms = format & flags.encodeQuery ? encodeURIComponent(query) : query;

      if (format & flags.spaceToPlus) {
        terms = terms.replaceAll(format & flags.encodeQuery ? "%20" : " ", "+");
      }

      const url =
        !query && format & flags.openBasePath
          ? new URL("/", template)
          : new URL(entry.u.replaceAll("{searchTerms}", () => terms));

      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.hostname.startsWith(".") ||
        url.hostname.includes("..") ||
        (dynamicHost &&
          !url.hostname
            .split(".")
            .every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label)))
      ) {
        return null;
      }

      return {
        url: url.href,
        service: entry.s,
        // Query-derived hostnames never get an icon while the user is still typing.
        siteOrigin: dynamicHost ? "" : template.origin,
      };
    } catch {
      // Some bangs put the query in a hostname, where spaces are invalid.
    }

    return null;
  }

  function suggestBangs(prefix, limit = defaults.bangSuggestionLimit) {
    if (limit === 0) {
      return [];
    }

    // Among prefixes, the exact match is always shortest. Ties keep catalog order.
    aliases ??= [...bangs.keys()].sort((a, b) => a.length - b.length);
    const needle = prefix.toLowerCase();
    const matches = [];

    for (const alias of aliases) {
      if (!alias.startsWith(needle)) {
        continue;
      }

      const service = bangs.get(alias).s;
      const siteOrigin = resolveBang(`!${alias}`)?.siteOrigin ?? "";
      matches.push({ alias, service, siteOrigin });

      if (matches.length === limit) {
        break;
      }
    }

    return matches;
  }

  return { resolveBang, suggestBangs };
}
