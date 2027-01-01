import { useEffect, useState } from 'react';
import type { LngLat } from './metrics.ts';

const DENIED =
  'Location is turned off for this app. Drop a pin to start from, or allow location in your phone settings.';
const UNAVAILABLE = "Couldn't find your location. Try again, or drop a pin to start from.";

const explain = (error: GeolocationPositionError) => (error.code === error.PERMISSION_DENIED ? DENIED : UNAVAILABLE);
const toLngLat = ({ coords }: GeolocationPosition): LngLat => [coords.longitude, coords.latitude];

export function locate(): Promise<LngLat> {
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(
      (position) => resolve(toLngLat(position)),
      (error) => reject(new Error(explain(error))),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
    ),
  );
}

export type Live = { position: LngLat | null; status: 'finding' | 'live' | 'lost' | 'denied' };

export function useLivePosition(active: boolean): Live {
  const [live, setLive] = useState<Live>({ position: null, status: 'finding' });
  useEffect(() => {
    if (!active) return;
    setLive({ position: null, status: 'finding' });
    const watch = navigator.geolocation.watchPosition(
      (position) => setLive({ position: toLngLat(position), status: 'live' }),
      (error) => setLive(({ position }) => ({ position, status: error.code === error.PERMISSION_DENIED ? 'denied' : 'lost' })),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 5_000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [active]);
  return live;
}
