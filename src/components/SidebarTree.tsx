import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  CalendarOff,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderTree,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  MapPin,
  Music,
  Video,
} from "lucide-react";
import { api } from "../api";
import type { DirNode, MediaKind } from "../types";

export type SmartFilter =
  | "all"
  | "hasGps"
  | "noGps"
  | "missingDate"
  | "brokenKorean";

interface SidebarTreeProps {
  drawerOpen: boolean;
  onToggleDrawer: () => void;
  currentDir: string;
  onSelectDirectory: (path: string) => void;
  kindFilter: MediaKind | "all";
  onChangeKindFilter: (k: MediaKind | "all") => void;
  smartFilter: SmartFilter;
  onChangeSmartFilter: (f: SmartFilter) => void;
  dropTargetPath?: string | null;
  isDraggingFiles?: boolean;
  counts: {
    total: number;
    audio: number;
    image: number;
    video: number;
    hasGps: number;
    noGps: number;
    missingDate: number;
    brokenKorean: number;
  };
}

interface TreeBranchProps {
  node: DirNode;
  depth: number;
  currentDir: string;
  onSelect: (path: string) => void;
  dropTargetPath?: string | null;
  isDraggingFiles?: boolean;
}

function TreeBranch({
  node,
  depth,
  currentDir,
  onSelect,
  dropTargetPath,
  isDraggingFiles = false,
}: TreeBranchProps) {
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<DirNode[] | null>(null);
  const [loading, setLoading] = useState(false);

  const isActive = currentDir.toLowerCase() === node.path.toLowerCase();
  const isDropTarget =
    isDraggingFiles &&
    !!dropTargetPath &&
    dropTargetPath.toLowerCase() === node.path.toLowerCase();

  useEffect(() => {
    if (!isDropTarget || !node.hasChildren || expanded) return;
    const timer = window.setTimeout(async () => {
      setExpanded(true);
      if (children === null) {
        setLoading(true);
        try {
          const subs = await api.getSubdirectories(node.path);
          setChildren(subs);
        } catch {
          setChildren([]);
        } finally {
          setLoading(false);
        }
      }
    }, 650);
    return () => window.clearTimeout(timer);
  }, [isDropTarget, node.hasChildren, node.path, expanded, children]);

  const toggleExpand = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!node.hasChildren) return;
    const next = !expanded;
    setExpanded(next);
    if (next && children === null) {
      setLoading(true);
      try {
        const subs = await api.getSubdirectories(node.path);
        setChildren(subs);
      } catch {
        setChildren([]);
      } finally {
        setLoading(false);
      }
    }
  };

  const handleClick = async () => {
    onSelect(node.path);
    if (node.hasChildren && !expanded) {
      setExpanded(true);
      if (children === null) {
        setLoading(true);
        try {
          const subs = await api.getSubdirectories(node.path);
          setChildren(subs);
        } catch {
          setChildren([]);
        } finally {
          setLoading(false);
        }
      }
    }
  };

  return (
    <div>
      <div
        data-drop-dir={node.path}
        data-drop-dir-name={node.name}
        onClick={handleClick}
        style={{ paddingLeft: `${depth * 11 + 8}px` }}
        className={`group flex items-center gap-1.5 py-1.5 pr-2 rounded-xl cursor-pointer text-xs transition-all ${
          isDropTarget
            ? "bg-[#FF6B1A]/30 ring-2 ring-[#FF6B1A] text-white font-bold shadow-studio-orange"
            : isActive
            ? "bg-[#FF6B1A] text-white font-semibold shadow-sm"
            : "text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
        }`}
      >
        <button
          type="button"
          onClick={toggleExpand}
          className={`w-4 h-4 flex items-center justify-center rounded hover:bg-black/20 ${
            node.hasChildren ? "opacity-90" : "opacity-0 pointer-events-none"
          }`}
        >
          {expanded ? (
            <ChevronDown
              className={`w-3.5 h-3.5 ${
                isActive ? "text-white" : "text-zinc-500"
              }`}
            />
          ) : (
            <ChevronRight
              className={`w-3.5 h-3.5 ${
                isActive ? "text-white" : "text-zinc-500"
              }`}
            />
          )}
        </button>

        {node.category === "drive" ? (
          <HardDrive
            className={`w-3.5 h-3.5 shrink-0 ${
              isActive ? "text-white" : "text-sky-400"
            }`}
          />
        ) : expanded || isActive ? (
          <FolderOpen
            className={`w-3.5 h-3.5 shrink-0 ${
              isActive ? "text-white" : "text-[#FF6B1A]"
            }`}
          />
        ) : (
          <Folder className="w-3.5 h-3.5 text-zinc-500 group-hover:text-[#FF8A47] shrink-0" />
        )}

        <span className="truncate flex-1" title={node.path}>
          {node.name}
        </span>

        {isDropTarget && (
          <span className="px-1.5 py-0.5 rounded-full bg-[#FF6B1A] text-white text-[9px] font-bold shrink-0">
            이동
          </span>
        )}
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="overflow-hidden"
          >
            {loading && (
              <div
                style={{ paddingLeft: `${(depth + 1) * 11 + 24}px` }}
                className="py-1 text-[11px] text-zinc-500"
              >
                불러오는 중...
              </div>
            )}
            {children?.map((child) => (
              <TreeBranch
                key={child.path}
                node={child}
                depth={depth + 1}
                currentDir={currentDir}
                onSelect={onSelect}
                dropTargetPath={dropTargetPath}
                isDraggingFiles={isDraggingFiles}
              />
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export const SidebarTree: React.FC<SidebarTreeProps> = ({
  drawerOpen,
  onToggleDrawer,
  currentDir,
  onSelectDirectory,
  kindFilter,
  onChangeKindFilter,
  smartFilter,
  onChangeSmartFilter,
  dropTargetPath,
  isDraggingFiles = false,
  counts,
}) => {
  const [roots, setRoots] = useState<DirNode[]>([]);

  useEffect(() => {
    api.getRootLocations().then(setRoots).catch(() => {});
  }, []);

  const quickRoots = roots.filter((r) => r.category === "quick");
  const driveRoots = roots.filter((r) => r.category === "drive");

  const dockItems: {
    id: MediaKind | "all";
    label: string;
    icon: React.FC<{ className?: string }>;
    count: number;
  }[] = [
    { id: "all", label: "전체 미디어", icon: LayoutGrid, count: counts.total },
    { id: "audio", label: "오디오 스튜디오", icon: Music, count: counts.audio },
    { id: "image", label: "포토 & EXIF", icon: ImageIcon, count: counts.image },
    { id: "video", label: "비디오 스위트", icon: Video, count: counts.video },
  ];

  return (
    <div className="flex items-stretch gap-3 pl-4 py-2 shrink-0 h-full">
      {/* Slim Vertical Floating Pill Icon Rail (Directly from Reference Left Rail!) */}
      <nav className="w-14 rounded-full bg-[#13131A] border border-white/10 py-3 flex flex-col items-center justify-between shadow-studio-card shrink-0">
        <div className="flex flex-col items-center gap-2.5">
          {dockItems.map((item) => {
            const Icon = item.icon;
            const active = kindFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onChangeKindFilter(item.id);
                  if (smartFilter !== "all") onChangeSmartFilter("all");
                }}
                title={`${item.label} (${item.count})`}
                className="relative w-10 h-10 rounded-full flex items-center justify-center cursor-pointer group"
              >
                {active && (
                  <motion.span
                    layoutId="dockActiveCircle"
                    transition={{ type: "spring", stiffness: 420, damping: 30 }}
                    className="absolute inset-0 rounded-full bg-white text-zinc-950 shadow-md"
                  />
                )}
                <Icon
                  className={`relative z-10 w-4 h-4 transition-colors ${
                    active
                      ? "text-zinc-950"
                      : "text-zinc-400 group-hover:text-white"
                  }`}
                />
              </button>
            );
          })}

          <div className="w-6 h-px bg-white/10 my-1" />

          {/* Smart Quick Icons on Dock */}
          {[
            {
              id: "hasGps" as const,
              label: `GPS 포함 (${counts.hasGps})`,
              icon: MapPin,
            },
            {
              id: "missingDate" as const,
              label: `촬영일 누락 (${counts.missingDate})`,
              icon: CalendarOff,
            },
            {
              id: "brokenKorean" as const,
              label: `깨진 한글 의심 (${counts.brokenKorean})`,
              icon: AlertTriangle,
            },
          ].map((sf) => {
            const Icon = sf.icon;
            const active = smartFilter === sf.id;
            return (
              <button
                key={sf.id}
                type="button"
                onClick={() =>
                  onChangeSmartFilter(active ? "all" : sf.id)
                }
                title={sf.label}
                className={`w-9 h-9 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                  active
                    ? "bg-[#FF6B1A] text-white shadow-studio-orange"
                    : "text-zinc-500 hover:text-zinc-200 hover:bg-white/5"
                }`}
              >
                <Icon className="w-4 h-4" />
              </button>
            );
          })}
        </div>

        {/* Bottom Folder Tree Drawer Toggle */}
        <motion.button
          type="button"
          whileHover={{ scale: 1.1 }}
          whileTap={{ scale: 0.92 }}
          onClick={onToggleDrawer}
          title={drawerOpen ? "폴더 트리 숨기기" : "폴더 트리 펼치기"}
          className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
            drawerOpen
              ? "bg-[#FF6B1A]/20 text-[#FF6B1A] border border-[#FF6B1A]/40"
              : "text-zinc-400 hover:text-white hover:bg-white/5"
          }`}
        >
          <FolderTree className="w-4 h-4" />
        </motion.button>
      </nav>

      {/* Spring-Animated Collapsible Folder Explorer Card */}
      <AnimatePresence initial={false}>
        {drawerOpen && (
          <motion.aside
            key="folder-drawer"
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 228, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 360, damping: 34 }}
            className="rounded-3xl bg-[#13131A] border border-white/10 shadow-studio-card overflow-hidden flex flex-col shrink-0"
          >
            <div className="w-[228px] px-4 pt-4 pb-2.5 border-b border-white/[0.06] flex items-center justify-between">
              <span className="text-xs font-bold tracking-tight text-zinc-100">
                Directories
              </span>
              <span className="text-[10px] font-mono text-zinc-500">
                LOCAL FS
              </span>
            </div>

            <div className="w-[228px] flex-1 overflow-y-auto p-2.5 space-y-4">
              {quickRoots.length > 0 && (
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1.5 px-2">
                    Quick Access
                  </div>
                  <div className="space-y-0.5">
                    {quickRoots.map((node) => (
                      <TreeBranch
                        key={node.path}
                        node={node}
                        depth={0}
                        currentDir={currentDir}
                        onSelect={onSelectDirectory}
                        dropTargetPath={dropTargetPath}
                        isDraggingFiles={isDraggingFiles}
                      />
                    ))}
                  </div>
                </div>
              )}

              {driveRoots.length > 0 && (
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1.5 px-2">
                    Storage Volumes
                  </div>
                  <div className="space-y-0.5">
                    {driveRoots.map((node) => (
                      <TreeBranch
                        key={node.path}
                        node={node}
                        depth={0}
                        currentDir={currentDir}
                        onSelect={onSelectDirectory}
                        dropTargetPath={dropTargetPath}
                        isDraggingFiles={isDraggingFiles}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
};
