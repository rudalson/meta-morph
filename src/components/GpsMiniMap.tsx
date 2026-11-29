import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { Loader2, MapPin, Search, WifiOff } from "lucide-react";

interface GpsMiniMapProps {
  lat?: number;
  lng?: number;
  isMixed?: boolean;
  onSelectCoords: (lat: number, lng: number) => void;
}

interface NominatimPlace {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
}

const pinIcon = L.divIcon({
  className: "metaeditor-gps-pin",
  html: `<div style="width:28px;height:28px;display:flex;align-items:center;justify-content:center;transform:translate(-14px,-25px);filter:drop-shadow(0 4px 10px rgba(255,107,26,0.75));">
    <svg width="28" height="28" viewBox="0 0 24 24" fill="#FF6B1A" stroke="#ffffff" stroke-width="2">
      <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
      <circle cx="12" cy="10" r="3.2" fill="#09090B"></circle>
    </svg>
  </div>`,
  iconSize: [28, 28],
  iconAnchor: [0, 0],
});

export const GpsMiniMap: React.FC<GpsMiniMapProps> = ({
  lat,
  lng,
  isMixed,
  onSelectCoords,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onSelectRef = useRef(onSelectCoords);
  onSelectRef.current = onSelectCoords;

  const [offline, setOffline] = useState(!navigator.onLine);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<NominatimPlace[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    const goOnline = () => setOffline(false);
    const goOffline = () => setOffline(true);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const initLat = lat ?? 37.5665;
    const initLng = lng ?? 126.978;
    const initZoom = lat !== undefined && lng !== undefined ? 14 : 10;

    const map = L.map(mapContainerRef.current, {
      center: [initLat, initLng],
      zoom: initZoom,
      zoomControl: true,
      attributionControl: false,
    });

    const tiles = L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        maxZoom: 19,
      }
    );

    tiles.on("tileerror", () => {
      if (!navigator.onLine) {
        setOffline(true);
      }
    });
    tiles.on("tileload", () => {
      setOffline(false);
    });
    tiles.addTo(map);

    map.on("click", (ev: L.LeafletMouseEvent) => {
      const nextLat = +ev.latlng.lat.toFixed(6);
      const nextLng = +ev.latlng.lng.toFixed(6);
      onSelectRef.current(nextLat, nextLng);
    });

    mapRef.current = map;

    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(mapContainerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (
      lat !== undefined &&
      lng !== undefined &&
      Number.isFinite(lat) &&
      Number.isFinite(lng)
    ) {
      if (!markerRef.current) {
        const marker = L.marker([lat, lng], {
          icon: pinIcon,
          draggable: true,
        }).addTo(map);
        marker.on("dragend", () => {
          const pos = marker.getLatLng();
          onSelectRef.current(+pos.lat.toFixed(6), +pos.lng.toFixed(6));
        });
        markerRef.current = marker;
      } else {
        markerRef.current.setLatLng([lat, lng]);
      }
      map.setView([lat, lng], Math.max(map.getZoom(), 13), { animate: true });
    } else if (markerRef.current) {
      markerRef.current.remove();
      markerRef.current = null;
    }
  }, [lat, lng]);

  const handleSearchPlace = async () => {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setSearchError(null);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&accept-language=ko&q=${encodeURIComponent(
        q
      )}`;
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new Error("검색 응답 오류");
      const data = (await res.json()) as NominatimPlace[];
      setResults(data);
      if (data.length === 0) {
        setSearchError("일치하는 장소를 찾지 못했습니다.");
      }
    } catch {
      setOffline(true);
      setSearchError(
        "오프라인 상태입니다. 아래 위도·경도 입력란으로 직접 설정하세요."
      );
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="space-y-2">
      {/* Place Geocoding Search Bar */}
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleSearchPlace();
              }
            }}
            placeholder="장소 검색 (예: 서울 남산타워)"
            className="w-full h-8 pl-8 pr-2 rounded-full bg-[#0D0D12] border border-white/10 focus:border-[#FF6B1A] focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-500"
          />
        </div>
        <button
          type="button"
          onClick={handleSearchPlace}
          disabled={searching || !query.trim()}
          className="h-8 px-3 rounded-full bg-white/10 hover:bg-[#FF6B1A] text-xs font-semibold text-white disabled:opacity-35 cursor-pointer shrink-0 transition-colors"
        >
          {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "검색"}
        </button>
      </div>

      {results.length > 0 && (
        <div className="rounded-2xl border border-white/10 bg-[#171720] max-h-36 overflow-y-auto divide-y divide-white/[0.06]">
          {results.map((place) => (
            <button
              key={place.place_id}
              type="button"
              onClick={() => {
                const nLat = +parseFloat(place.lat).toFixed(6);
                const nLng = +parseFloat(place.lon).toFixed(6);
                onSelectCoords(nLat, nLng);
                setResults([]);
              }}
              className="w-full text-left px-3 py-2 text-[11px] text-zinc-200 hover:bg-[#FF6B1A]/20 flex items-start gap-2 cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0 mt-0.5" />
              <span className="line-clamp-2">{place.display_name}</span>
            </button>
          ))}
        </div>
      )}

      {searchError && (
        <div className="text-[11px] text-amber-400 px-1">{searchError}</div>
      )}

      {/* Dark Map Viewport */}
      <div className="relative h-40 rounded-2xl overflow-hidden border border-white/10 bg-[#0D0D12]">
        <div ref={mapContainerRef} className="w-full h-full z-0" />

        {offline && (
          <div className="absolute inset-0 z-10 bg-zinc-950/90 flex flex-col items-center justify-center text-center p-3 gap-1.5">
            <WifiOff className="w-5 h-5 text-[#FF6B1A]" />
            <div className="text-xs font-semibold text-zinc-200">
              오프라인 좌표 직접 편집 모드
            </div>
            <div className="text-[11px] text-zinc-400">
              아래 위도·경도 숫자를 입력해 GPS 메타데이터를 수정할 수 있습니다.
            </div>
          </div>
        )}

        {!offline && lat === undefined && lng === undefined && (
          <div className="pointer-events-none absolute bottom-2 left-2 right-2 z-10 px-2.5 py-1 rounded-full bg-black/80 text-[10px] text-zinc-300 text-center">
            {isMixed
              ? "여러 좌표 혼재됨 · 지도 클릭 시 위치를 통일합니다"
              : "지도를 클릭해 촬영 위치 핀을 지정하세요"}
          </div>
        )}
      </div>
    </div>
  );
};
