import type { TFunction } from "i18next";

const noop = (): void => undefined;

const isTitleNode = (node: Node): boolean =>
  node.nodeName === "TITLE" || node.parentElement?.nodeName === "TITLE";

export function updateMetadata(document: Document, t: TFunction): () => void {
  const apply = (): void => {
    const metaTitleLocales = document.querySelector(
      "meta[name='title_locales']",
    );
    if (metaTitleLocales instanceof HTMLMetaElement) {
      const next = t(metaTitleLocales.content);
      // Assigning an identical title still mutates <head>, re-triggering us.
      if (document.title !== next) {
        document.title = next;
      }
    }
  };
  apply();
  if (typeof MutationObserver === "undefined") {
    return noop;
  }
  // Stay connected; skip our own <title> writes.
  const observer = new MutationObserver((records) => {
    if (records.some((r) => !isTitleNode(r.target))) {
      apply();
    }
  });
  observer.observe(document.head, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["content"],
  });
  return () => observer.disconnect();
}
