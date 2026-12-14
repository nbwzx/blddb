import { useEffect, RefObject, useState } from "react";

interface OptionalRefs {
  inputRef?: RefObject<HTMLInputElement | null>;
  selectRefs?: RefObject<Array<HTMLSelectElement> | null>;
  modeRef?: RefObject<HTMLSelectElement | null>;
}

const BASE_FONT_SIZE = 18;
const MAX_PASSES = 12;

function useResponsiveTable(
  tableRef: RefObject<HTMLTableElement | null>,
  divRef: RefObject<HTMLDivElement | null>,
  { inputRef, selectRefs, modeRef }: OptionalRefs = {},
) {
  const [fontSize, setFontSize] = useState<number>(BASE_FONT_SIZE);

  const adjustTableFontSize = () => {
    const table = tableRef.current;
    const div = divRef.current;
    if (!table || !div || !table.rows[0]) {
      return;
    }

    const cols = table.rows[0].cells.length;
    const fixedWidth = Math.round(
      cols * (document.body.clientWidth * 0.01) + (cols + 1) * (2 / 3),
    );
    const available = div.offsetWidth;

    table.style.fontSize = `${BASE_FONT_SIZE}px`;
    let measured = table.offsetWidth;
    if (measured <= available) {
      setFontSize(BASE_FONT_SIZE);
      return;
    }

    // Text width is roughly linear in font size, but hinting and rounding
    // make a single extrapolation overshoot; converge against measured width.
    let size = BASE_FONT_SIZE;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const textWidth = measured - fixedWidth;
      if (textWidth <= 0 || available <= fixedWidth) {
        break;
      }
      size = (size * (available - fixedWidth)) / textWidth;
      table.style.fontSize = `${size}px`;
      measured = table.offsetWidth;
      if (measured <= available) {
        break;
      }
    }
    setFontSize(size);
  };

  useEffect(() => {
    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(adjustTableFontSize);
    };

    const observer = new MutationObserver((mutationsList) => {
      if (mutationsList && tableRef.current) {
        inputRef?.current?.blur();
        selectRefs?.current?.forEach((selectRef) => selectRef.blur());
        modeRef?.current?.blur();
        adjustTableFontSize();
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", onResize);

    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableRef, divRef, inputRef, selectRefs, modeRef]);

  return { adjustTableFontSize, fontSize };
}

export default useResponsiveTable;
