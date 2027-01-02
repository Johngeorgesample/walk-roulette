import type { Feature, FeatureCollection } from 'geojson';
import maplibregl, { type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import { type Circle, circleRing, type LngLat } from './metrics.ts';
import type { PitStop } from './scoring.ts';

const TILE_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const PITTSBURGH: LngLat = [-79.99, 40.44];
const DRAW_MS = 1100;
// Clears the buttons above and the attribution below.
const FIT_PADDING = { top: 130, bottom: 56, left: 36, right: 36 };
const INK = '#1b1b4b';
const LACE = '#ff2e74';

// Shown until the real style arrives, so the route never depends on the tile server.
const BLANK: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eceee6' } }],
};

type Props = {
  line: LngLat[] | null;
  blocked: Circle[];
  pin: LngLat | null;
  pitStop?: PitStop | null;
  me: LngLat | null;
  meIsStale: boolean;
  follow: boolean;
  initialCenter: LngLat | null;
  onTap: (point: LngLat) => void;
};

const lineFeature = (coordinates: LngLat[]): Feature => ({
  type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates },
});
const collection = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });
const lineData = (line: LngLat[] | null) => collection(line && line.length > 1 ? [lineFeature(line)] : []);
const circleData = (circles: Circle[]) =>
  collection(circles.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circleRing(c)] } })));

const prefersStill = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Drawn here because text arrows need fonts from the tile server.
function arrowImage(): ImageData {
  const context = Object.assign(document.createElement('canvas'), { width: 48, height: 48 }).getContext('2d')!;
  context.lineCap = context.lineJoin = 'round';
  for (const [color, width] of [['#fff', 18], [INK, 9]] as const) {
    context.strokeStyle = color;
    context.lineWidth = width;
    context.stroke(new Path2D('M17 12 L32 24 L17 36'));
  }
  return context.getImageData(0, 0, 48, 48);
}

function addOverlays(map: maplibregl.Map) {
  const empty = collection([]);
  // Namespaced because the tile style ships its own "arrow".
  map.addImage('route-arrow', arrowImage(), { pixelRatio: 2 });
  // Arrows get their own source: if the sprite is stuck loading, the line still draws.
  for (const id of ['blocked', 'route', 'arrows']) map.addSource(id, { type: 'geojson', data: empty });
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
  map.addLayer({ id: 'blocked', source: 'blocked', type: 'fill', paint: { 'fill-color': INK, 'fill-opacity': 0.35 } });
  map.addLayer({ id: 'blocked-edge', source: 'blocked', type: 'line', paint: { 'line-color': INK, 'line-width': 5 } });
  map.addLayer({ id: 'casing', source: 'route', type: 'line', layout: round, paint: { 'line-color': '#fff', 'line-width': 12 } });
  map.addLayer({ id: 'route', source: 'route', type: 'line', layout: round, paint: { 'line-color': LACE, 'line-width': 7 } });
  map.addLayer({
    id: 'arrows', source: 'arrows', type: 'symbol',
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 70, 'icon-image': 'route-arrow', 'icon-allow-overlap': true },
  });
}

const setSource = (map: maplibregl.Map, id: string, data: FeatureCollection) =>
  map.getSource<GeoJSONSource>(id)?.setData(data);

function fitLine(map: maplibregl.Map, line: LngLat[]) {
  const bounds = line.reduce((box, point) => box.extend(point), new maplibregl.LngLatBounds(line[0], line[0]));
  map.resize();
  map.fitBounds(bounds, { padding: FIT_PADDING, animate: !prefersStill(), duration: 500 });
}

function drawLine(map: maplibregl.Map, line: LngLat[]): () => void {
  if (prefersStill()) {
    setSource(map, 'route', lineData(line));
    return () => {};
  }
  const started = performance.now();
  let frame = requestAnimationFrame(function draw(now) {
    const progress = Math.min(1, Math.max(0, (now - started) / DRAW_MS));
    setSource(map, 'route', lineData(line.slice(0, Math.ceil(progress * line.length))));
    if (progress < 1) frame = requestAnimationFrame(draw);
  });
  return () => cancelAnimationFrame(frame);
}

async function loadTiles(map: maplibregl.Map, isGone: () => boolean) {
  try {
    const style = await (await fetch(TILE_STYLE)).json();
    if (!isGone()) map.setStyle(style, { diff: false });
  } catch {
    addEventListener('online', () => !isGone() && loadTiles(map, isGone), { once: true });
  }
}

function useMarker(map: React.RefObject<maplibregl.Map | null>, point: LngLat | null, className: string, label?: string) {
  useEffect(() => {
    if (!map.current || !point) return;
    const element = Object.assign(document.createElement('div'), { className });
    if (label) {
      element.textContent = label;
      element.title = label;
    }
    const marker = new maplibregl.Marker({ element }).setLngLat(point).addTo(map.current);
    return () => void marker.remove();
  }, [map, point, className, label]);
}

export function LoopMap({ line, blocked, pin, pitStop = null, me, meIsStale, follow, initialCenter, onTap }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map>(null);
  const latest = useRef({ line, blocked, onTap });
  latest.current = { line, blocked, onTap };

  useEffect(() => {
    let gone = false;
    const created = new maplibregl.Map({
      container: container.current!,
      style: BLANK,
      center: initialCenter ?? PITTSBURGH,
      zoom: initialCenter ? 14 : 11,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
    });
    created.touchZoomRotate.disableRotation();
    created.addControl(new maplibregl.AttributionControl({
      compact: false,
      customAttribution: 'Routes © <a href="https://openrouteservice.org">openrouteservice.org</a> by HeiGIT, data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }));
    created.on('style.load', () => {
      addOverlays(created);
      setSource(created, 'route', lineData(latest.current.line));
      setSource(created, 'arrows', lineData(latest.current.line));
      setSource(created, 'blocked', circleData(latest.current.blocked));
    });
    created.on('click', ({ lngLat }) => latest.current.onTap([lngLat.lng, lngLat.lat]));
    const observer = new ResizeObserver(() => created.resize());
    observer.observe(container.current!);
    map.current = created;
    loadTiles(created, () => gone);
    return () => {
      gone = true;
      observer.disconnect();
      created.remove();
    };
    // The map outlives every prop change; the effects below feed it updates.
  }, []);

  useEffect(() => {
    setSource(map.current!, 'route', lineData(null));
    setSource(map.current!, 'arrows', lineData(line));
    if (!line) return;
    fitLine(map.current!, line);
    return drawLine(map.current!, line);
  }, [line]);

  useEffect(() => void setSource(map.current!, 'blocked', circleData(blocked)), [blocked]);

  useEffect(() => {
    if (follow && me) map.current!.easeTo({ center: me, zoom: Math.max(map.current!.getZoom(), 16), animate: !prefersStill() });
  }, [follow, me]);

  useEffect(() => {
    if (!follow && line) fitLine(map.current!, line);
  }, [follow]);

  useMarker(map, pin, 'start-marker');
  useMarker(map, pitStop?.point ?? null, 'pit-stop-marker', pitStop ? '★' : undefined);
  useMarker(map, me, meIsStale ? 'me-marker stale' : 'me-marker');

  return <div ref={container} className="map" role="region" aria-label="Map" />;
}
