import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";

/** Smoothly counts numbers up/down with cubic-out easing */
export const AnimatedCounter: React.FC<{
  value: number;
  className?: string;
}> = ({ value, className = "" }) => {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const start = prevRef.current;
    const end = value;
    if (start === end) return;

    const duration = 480;
    const startTime = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(start + (end - start) * eased));
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        prevRef.current = end;
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return <span className={className}>{display.toLocaleString()}</span>;
};

/** 4-bar studio equalizer indicator */
export const EqualizerBars: React.FC<{
  playing: boolean;
  colorClass?: string;
  size?: "sm" | "md";
}> = ({ playing, colorClass = "bg-white", size = "sm" }) => {
  const h = size === "md" ? "h-4" : "h-3";
  const w = size === "md" ? "w-1" : "w-0.5";
  return (
    <span className={`inline-flex items-end gap-[2px] ${h}`}>
      <span
        className={`${w} h-full rounded-full ${colorClass} ${
          playing ? "animate-eq-1" : "scale-y-35"
        } transition-transform`}
      />
      <span
        className={`${w} h-full rounded-full ${colorClass} ${
          playing ? "animate-eq-2" : "scale-y-75"
        } transition-transform`}
      />
      <span
        className={`${w} h-full rounded-full ${colorClass} ${
          playing ? "animate-eq-3" : "scale-y-50"
        } transition-transform`}
      />
      <span
        className={`${w} h-full rounded-full ${colorClass} ${
          playing ? "animate-eq-4" : "scale-y-65"
        } transition-transform`}
      />
    </span>
  );
};

/** Signature STUDI[O] Vinyl / Camera Aperture Emblem */
export const VinylApertureEmblem: React.FC<{
  spinning?: boolean;
  size?: number;
}> = ({ spinning = false, size = 38 }) => {
  return (
    <motion.span
      whileHover={{ scale: 1.12, rotate: 25 }}
      transition={{ type: "spring", stiffness: 360, damping: 18 }}
      style={{ width: size, height: size }}
      className="inline-flex items-center justify-center rounded-full bg-zinc-900 border border-white/15 shadow-lg relative shrink-0 align-middle mx-0.5"
    >
      <svg
        viewBox="0 0 40 40"
        className={`w-full h-full ${spinning ? "animate-vinyl-spin" : ""}`}
      >
        <circle cx="20" cy="20" r="19" fill="#141419" />
        <circle
          cx="20"
          cy="20"
          r="15.5"
          fill="none"
          stroke="rgba(255,255,255,0.10)"
          strokeWidth="1"
          strokeDasharray="6 4"
        />
        <circle
          cx="20"
          cy="20"
          r="12"
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="1"
        />
        <circle cx="20" cy="20" r="7.5" fill="#FF6B1A" />
        <circle cx="20" cy="20" r="2.6" fill="#09090B" />
        <path
          d="M 20 3 A 17 17 0 0 1 34 11"
          fill="none"
          stroke="rgba(255,107,26,0.55)"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    </motion.span>
  );
};

/** GPU-friendly 3D micro-tilt + cursor radial spotlight card (zero React re-renders on mousemove!) */
export const TiltSpotlightCard: React.FC<{
  children: React.ReactNode;
  className?: string;
  selected?: boolean;
  onClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
  onDoubleClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
  onContextMenu?: (e: React.MouseEvent<HTMLDivElement>) => void;
  onPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void;
}> = ({
  children,
  className = "",
  selected = false,
  onClick,
  onDoubleClick,
  onContextMenu,
  onPointerDown,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rx = ((y / rect.height - 0.5) * -7).toFixed(2);
    const ry = ((x / rect.width - 0.5) * 7).toFixed(2);
    el.style.setProperty("--mx", `${x}px`);
    el.style.setProperty("--my", `${y}px`);
    el.style.transform = `perspective(850px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-2px)`;
  };

  const handleMouseLeave = () => {
    const el = cardRef.current;
    if (!el) return;
    el.style.transform =
      "perspective(850px) rotateX(0deg) rotateY(0deg) translateY(0px)";
  };

  return (
    <div
      ref={cardRef}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onPointerDown={onPointerDown}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      style={{
        transition: "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)",
        willChange: "transform",
      }}
      className={`group relative overflow-hidden ${className}`}
    >
      {/* Dynamic Cursor Spotlight Overlay */}
      <div
        className="pointer-events-none absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-300 z-10"
        style={{
          background: selected
            ? "radial-gradient(240px circle at var(--mx, 50%) var(--my, 50%), rgba(255,255,255,0.20), transparent 70%)"
            : "radial-gradient(240px circle at var(--mx, 50%) var(--my, 50%), rgba(255,107,26,0.16), transparent 70%)",
        }}
      />
      {children}
    </div>
  );
};
