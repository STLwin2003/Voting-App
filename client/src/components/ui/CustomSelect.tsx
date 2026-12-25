import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown } from "lucide-react";
import "./custom-select.css";

export interface CustomSelectOption {
  value: string;
  label: string;
  triggerLabel?: string;
  disabled?: boolean;
  swatch?: CSSProperties;
}

export interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<CustomSelectOption>;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  name?: string;
  className?: string;
  triggerClassName?: string;
  style?: CSSProperties;
  menuMinWidth?: number;
  variant?: "admin" | "voter";
  block?: boolean;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  minWidth: number;
  maxWidth: number;
  maxHeight: number;
  placement: "bottom" | "top";
}

const VIEWPORT_PADDING = 10;
const MENU_GAP = 6;
const DEFAULT_MAX_HEIGHT = 280;

export function CustomSelect({
  value,
  onChange,
  options,
  placeholder = "Select…",
  disabled = false,
  id,
  name,
  className = "",
  triggerClassName = "",
  style,
  menuMinWidth,
  variant = "admin",
  block = true,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
}: CustomSelectProps) {
  const generatedId = useId();
  const listboxId = `${generatedId}-listbox`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const typeaheadRef = useRef({ query: "", timer: 0 });

  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const isOpen = open && !disabled;

  const selectedIndex = useMemo(
    () => options.findIndex((opt) => opt.value === value),
    [options, value],
  );
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const findNextEnabled = useCallback(
    (start: number, step: 1 | -1) => {
      if (options.length === 0) return -1;
      for (let i = 0; i < options.length; i += 1) {
        const idx = (start + step * i + options.length) % options.length;
        if (!options[idx].disabled) return idx;
      }
      return -1;
    },
    [options],
  );

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const spaceBelow = vh - rect.bottom - VIEWPORT_PADDING - MENU_GAP;
    const spaceAbove = rect.top - VIEWPORT_PADDING - MENU_GAP;
    const estimatedHeight = Math.min(
      DEFAULT_MAX_HEIGHT,
      Math.max(56, options.length * 42 + 14),
    );

    const openUp =
      spaceBelow < Math.min(estimatedHeight, 180) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(
      110,
      Math.min(DEFAULT_MAX_HEIGHT, openUp ? spaceAbove : spaceBelow),
    );

    const maxWidth = Math.max(160, vw - VIEWPORT_PADDING * 2);
    const minWidth = Math.min(
      maxWidth,
      Math.max(rect.width, menuMinWidth ?? 0),
    );

    // Measure actual width if rendered so menu stays inside right edge
    const renderedWidth = menuRef.current?.offsetWidth ?? minWidth;
    const desiredWidth = Math.max(minWidth, Math.min(renderedWidth, maxWidth));
    let left = rect.left;
    if (left + desiredWidth > vw - VIEWPORT_PADDING) {
      left = Math.max(VIEWPORT_PADDING, vw - VIEWPORT_PADDING - desiredWidth);
    }
    if (left < VIEWPORT_PADDING) left = VIEWPORT_PADDING;

    const placement = openUp ? "top" : "bottom";

    setCoords({
      top: openUp ? undefined : rect.bottom + MENU_GAP,
      bottom: openUp
        ? Math.max(VIEWPORT_PADDING, vh - rect.top + MENU_GAP)
        : undefined,
      left,
      minWidth,
      maxWidth,
      maxHeight,
      placement,
    });
  }, [menuMinWidth, options.length]);

  const openMenu = useCallback(
    (preferIndex?: number) => {
      if (disabled) return;
      const initial =
        preferIndex !== undefined
          ? preferIndex
          : selectedIndex >= 0 && !options[selectedIndex]?.disabled
            ? selectedIndex
            : findNextEnabled(0, 1);
      setHighlightedIndex(initial);
      setOpen(true);
    },
    [disabled, findNextEnabled, options, selectedIndex],
  );

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    setHighlightedIndex(-1);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  // Recompute position on open, resize, and external scrolls
  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen, updatePosition]);

  useEffect(() => {
    if (!isOpen) return;
    const handleScroll = (event: Event) => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) {
        return;
      }
      updatePosition();
    };
    const handleResize = () => updatePosition();
    const handleEscapeCapture = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeMenu(true);
      }
    };
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);
    window.addEventListener("keydown", handleEscapeCapture, true);
    return () => {
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("keydown", handleEscapeCapture, true);
    };
  }, [isOpen, updatePosition, closeMenu]);

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      closeMenu(false);
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => document.removeEventListener("pointerdown", handlePointerDown, true);
  }, [isOpen, closeMenu]);

  // Scroll highlighted option into view
  useEffect(() => {
    if (!isOpen || highlightedIndex < 0) return;
    const el = optionRefs.current[highlightedIndex];
    el?.scrollIntoView({ block: "nearest" });
  }, [isOpen, highlightedIndex]);

  // Clean up typeahead timer
  useEffect(() => {
    const typeahead = typeaheadRef.current;
    return () => {
      window.clearTimeout(typeahead.timer);
    };
  }, []);

  function selectOption(opt: CustomSelectOption) {
    if (opt.disabled) return;
    if (opt.value !== value) {
      onChange(opt.value);
    }
    closeMenu(true);
  }

  function handleTypeahead(char: string) {
    const state = typeaheadRef.current;
    window.clearTimeout(state.timer);
    state.query += char.toLowerCase();
    state.timer = window.setTimeout(() => {
      state.query = "";
    }, 550);

    const startFrom = highlightedIndex >= 0 ? highlightedIndex + 1 : Math.max(0, selectedIndex + 1);
    for (let i = 0; i < options.length; i += 1) {
      const idx = (startFrom + i) % options.length;
      const opt = options[idx];
      if (!opt.disabled && opt.label.toLowerCase().startsWith(state.query)) {
        if (isOpen) {
          setHighlightedIndex(idx);
        } else {
          openMenu(idx);
        }
        return;
      }
    }
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;

    if (!isOpen) {
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "Enter" ||
        event.key === " "
      ) {
        event.preventDefault();
        openMenu();
      } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        handleTypeahead(event.key);
      }
      return;
    }

    switch (event.key) {
      case "ArrowDown": {
        event.preventDefault();
        const next = findNextEnabled(highlightedIndex + 1, 1);
        if (next >= 0) setHighlightedIndex(next);
        break;
      }
      case "ArrowUp": {
        event.preventDefault();
        const start = highlightedIndex <= 0 ? options.length - 1 : highlightedIndex - 1;
        const prev = findNextEnabled(start, -1);
        if (prev >= 0) setHighlightedIndex(prev);
        break;
      }
      case "Home": {
        event.preventDefault();
        const first = findNextEnabled(0, 1);
        if (first >= 0) setHighlightedIndex(first);
        break;
      }
      case "End": {
        event.preventDefault();
        const last = findNextEnabled(options.length - 1, -1);
        if (last >= 0) setHighlightedIndex(last);
        break;
      }
      case "Enter":
      case " ": {
        event.preventDefault();
        const opt = options[highlightedIndex];
        if (opt && !opt.disabled) {
          selectOption(opt);
        } else {
          closeMenu(true);
        }
        break;
      }
      case "Escape": {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
        break;
      }
      case "Tab": {
        closeMenu(false);
        break;
      }
      default: {
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          handleTypeahead(event.key);
        }
      }
    }
  }

  const displayText = selectedOption
    ? selectedOption.triggerLabel ?? selectedOption.label
    : placeholder;
  const isPlaceholder = !selectedOption;

  const menuPortal =
    typeof document !== "undefined"
      ? createPortal(
          <AnimatePresence>
            {isOpen && coords && (
              <motion.div
                ref={menuRef}
                id={listboxId}
                role="listbox"
                aria-label={ariaLabel}
                aria-labelledby={ariaLabelledBy}
                initial={{
                  opacity: 0,
                  scale: 0.98,
                  y: coords.placement === "top" ? 4 : -4,
                }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{
                  opacity: 0,
                  scale: 0.98,
                  y: coords.placement === "top" ? 4 : -4,
                }}
                transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                style={{
                  top: coords.top,
                  bottom: coords.bottom,
                  left: coords.left,
                  minWidth: coords.minWidth,
                  maxWidth: coords.maxWidth,
                  maxHeight: coords.maxHeight,
                }}
                className="cs-menu"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.preventDefault()}
              >
                {options.length === 0 ? (
                  <div className="cs-empty">No options available</div>
                ) : (
                  options.map((opt, idx) => {
                    const isSelected = opt.value === value;
                    const isHighlighted = idx === highlightedIndex;
                    return (
                      <button
                        key={`${opt.value}-${idx}`}
                        ref={(el) => {
                          optionRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        aria-disabled={opt.disabled || undefined}
                        disabled={opt.disabled}
                        className={`cs-option${isSelected ? " is-selected" : ""}${isHighlighted ? " is-highlighted" : ""}${opt.disabled ? " is-disabled" : ""}`}
                        onMouseEnter={() => {
                          if (!opt.disabled) setHighlightedIndex(idx);
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          selectOption(opt);
                        }}
                      >
                        <span className="cs-option-content">
                          {opt.swatch && (
                            <span
                              className="cs-swatch"
                              aria-hidden="true"
                              style={opt.swatch}
                            />
                          )}
                          <span className="cs-option-label">{opt.label}</span>
                        </span>
                        {isSelected && (
                          <Check
                            className="cs-check"
                            strokeWidth={2.3}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })
                )}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )
      : null;

  return (
    <div
      className={`cs-root${block ? " is-block" : ""}${className ? ` ${className}` : ""}`}
    >
      {name && <input type="hidden" name={name} value={value} />}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        disabled={disabled}
        style={style}
        className={`cs-trigger is-${variant}${isOpen ? " is-open" : ""}${triggerClassName ? ` ${triggerClassName}` : ""}`}
        onClick={(e) => {
          e.preventDefault();
          if (isOpen) closeMenu(false);
          else openMenu();
        }}
        onKeyDown={handleKeyDown}
      >
        <span
          className={`cs-trigger-value${isPlaceholder ? " is-placeholder" : ""}`}
        >
          {selectedOption?.swatch && (
            <span
              className="cs-swatch"
              aria-hidden="true"
              style={selectedOption.swatch}
            />
          )}
          <span className="cs-trigger-text">{displayText}</span>
        </span>
        <ChevronDown className="cs-chevron" strokeWidth={2} aria-hidden="true" />
      </button>
      {menuPortal}
    </div>
  );
}
