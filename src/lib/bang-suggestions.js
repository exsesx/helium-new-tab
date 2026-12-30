import { editedBang } from "./bangs.js";
import { loadBangResolver } from "./search.js";
import { cachedServiceIconUrl, markIconTone } from "./service-icons.js";

async function showIcon(option, origin) {
  const source = await cachedServiceIconUrl(origin);

  if (!source || !option.isConnected) {
    return;
  }

  const image = new Image();
  image.alt = "";
  image.className = "bang-favicon";
  image.onload = () => {
    markIconTone(image);
    option.prepend(image);
  };
  image.src = source;
}

export function createBangSuggestions({ input, list, updatePreview, limit, composing = false }) {
  const controller = new AbortController();
  const { signal } = controller;
  let token;
  let active;
  let showIcons = false;
  let overlapObserver;

  function watchPinnedSites() {
    const sites = document.getElementById("pinned-sites");
    const observer = new ResizeObserver(() => {
      const bottom = list.getBoundingClientRect().bottom;

      for (const link of sites.querySelectorAll("a")) {
        const covered = !list.hidden && link.getBoundingClientRect().top < bottom;
        link.classList.toggle("is-covered", covered);
      }
    });

    observer.observe(list);
    observer.observe(sites.parentElement);

    return observer;
  }

  function close() {
    active = null;
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-expanded", "false");
    list.hidden = true;
    list.replaceChildren();
  }

  function destroy() {
    controller.abort();
    token = null;
    close();
    overlapObserver?.disconnect();

    for (const link of document.querySelectorAll(".pinned-site.is-covered")) {
      link.classList.remove("is-covered");
    }
  }

  function accept(option) {
    const { start, end } = token;
    const { alias } = option.dataset;
    const replacement = `!${alias}`;

    close();
    input.setSelectionRange(start, end);
    token = { start, end: start + replacement.length, prefix: alias };

    // Chromium records insertText in undo history and fires input synchronously.
    if (!document.execCommand("insertText", false, replacement)) {
      input.setRangeText(replacement, start, end, "end");
      void updatePreview();
    }
  }

  function createOption({ alias, service, siteOrigin }, index) {
    const option = document.createElement("li");
    option.id = `${list.id}-${index}`;
    option.role = "option";
    option.setAttribute("aria-selected", "false");
    option.dataset.alias = alias;

    const trigger = document.createElement("span");
    trigger.textContent = `!${alias}`;
    const name = document.createElement("span");
    name.textContent = service;
    name.dir = "auto";
    option.append(trigger, name);

    if (showIcons && siteOrigin) {
      void showIcon(option, siteOrigin);
    }

    option.addEventListener("click", () => accept(option));

    return option;
  }

  async function update(icons = showIcons) {
    const { value, selectionStart, selectionEnd } = input;
    const editing =
      document.activeElement === input && !composing && selectionStart === selectionEnd;
    const next = editing && value.includes("!") ? editedBang(value, selectionStart) : null;

    const unchangedEdit =
      next?.start === token?.start &&
      next?.end === token?.end &&
      next?.prefix === token?.prefix &&
      icons === showIcons;

    if (unchangedEdit) {
      return;
    }

    showIcons = icons;
    token = next;
    close();

    if (!next) {
      return;
    }

    const resolver = await loadBangResolver().catch(() => null);

    if (next !== token || !resolver) {
      return;
    }

    const matches = resolver.suggestBangs(next.prefix, limit);

    if (!matches.length) {
      return;
    }

    list.classList.toggle("with-icons", showIcons);
    list.replaceChildren(...matches.map(createOption));
    list.hidden = false;
    list.scrollTop = 0;
    overlapObserver ??= watchPinnedSites();
    input.setAttribute("aria-expanded", "true");
  }

  function select(option) {
    active?.setAttribute("aria-selected", "false");
    active = option;
    active.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  }

  function handleKey(event) {
    if (list.hidden || composing) {
      return false;
    }

    const modified = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;

    if (modified && event.key !== "Enter" && event.key !== "Escape") {
      return false;
    }

    switch (event.key) {
      case "ArrowUp":
        select(active?.previousElementSibling ?? list.lastElementChild);
        break;

      case "ArrowDown":
        select(active?.nextElementSibling ?? list.firstElementChild);
        break;

      case "Tab":
        accept(active ?? list.firstElementChild);
        break;

      case "Enter":
        if (!active) {
          return false;
        }

        accept(active);
        break;

      case "Escape":
        close();
        break;

      default:
        return false;
    }

    return true;
  }

  list.addEventListener("mousedown", (event) => event.preventDefault(), { signal });

  const refresh = () => void update();

  input.addEventListener("blur", refresh, { signal });
  input.addEventListener("focus", refresh, { signal });
  document.addEventListener("selectionchange", refresh, { signal });

  function updateComposition(event) {
    composing = event.type === "compositionstart";
    void update();
  }

  input.addEventListener("compositionstart", updateComposition, { signal });
  input.addEventListener("compositionend", updateComposition, { signal });

  return { update, handleKey, destroy };
}
