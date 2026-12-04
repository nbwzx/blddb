import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/i18n/client";

export function postCuboltSet(target: Window | null, scramble: string): void {
  target?.postMessage({ type: "cubolt-set", scramble }, window.location.origin);
}

interface CuboltModalProps {
  open: boolean;
  src: string;
  scramble: string;
  onClose: () => void;
  onReady?: () => void;
  triggerRef: React.RefObject<HTMLElement | null>;
  frameRef: React.RefObject<HTMLIFrameElement | null>;
}

export default function CuboltModal({
  open,
  src,
  scramble,
  onClose,
  onReady,
  triggerRef,
  frameRef,
}: CuboltModalProps) {
  const { t } = useTranslation();
  const titleText = t("cubolt.title");
  const [loadedSrc, setLoadedSrc] = useState("");
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const scrambleRef = useRef(scramble);

  useEffect(() => {
    scrambleRef.current = scramble;
  }, [scramble]);

  const close = useCallback(() => {
    frameRef.current?.contentWindow?.postMessage(
      { type: "cubolt-stop" },
      window.location.origin,
    );
    onClose();
  }, [frameRef, onClose]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    closeRef.current?.focus();
    const trigger = triggerRef.current;
    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        close();
      }
      // Keep reverse Tab from wrapping out of the modal into the table behind it.
      if (
        e.key === "Tab" &&
        e.shiftKey &&
        document.activeElement === closeRef.current
      ) {
        e.preventDefault();
        frameRef.current?.focus();
      }
    };
    const handleMessage = (e: MessageEvent): void => {
      if (e.origin !== window.location.origin) {
        return;
      }
      if (e.source !== frameRef.current?.contentWindow) {
        return;
      }
      if (e.data === "cubolt-ready") {
        postCuboltSet(
          frameRef.current?.contentWindow ?? null,
          scrambleRef.current,
        );
        onReady?.();
      } else if (e.data === "cubolt-close") {
        close();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("message", handleMessage);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      if (trigger && document.contains(trigger)) {
        trigger.focus();
      }
    };
  }, [close, frameRef, onReady, open, triggerRef]);

  if (src === "") {
    return null;
  }

  return (
    <div
      className={`fixed inset-0 z-[9999] items-center justify-center bg-black/50 p-4 ${open ? "flex" : "hidden"}`}
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={titleText}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded border border-gray-400 bg-white shadow-lg dark:border-gray-600 dark:bg-gray-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-2 dark:border-gray-700">
          <h2 className="font-semibold">{titleText}</h2>
          <button
            ref={closeRef}
            type="button"
            aria-label={t("cubolt.close")}
            onClick={close}
            className="p-1 text-lg leading-none text-gray-500 hover:text-gray-700 dark:text-gray-300 dark:hover:text-gray-500"
          >
            ✕
          </button>
        </div>
        <iframe
          ref={frameRef}
          src={src}
          title={titleText}
          onLoad={() => setLoadedSrc(src)}
          className={`h-[82vh] w-full bg-transparent transition-opacity duration-200 motion-reduce:transition-none ${
            loadedSrc === src ? "opacity-100" : "opacity-0"
          }`}
        />
      </div>
    </div>
  );
}
