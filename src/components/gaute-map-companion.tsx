import type { ViewInstance } from 'react-native';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
  type RefObject,
} from 'react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { AccessibilityInfo, AppState, View } from 'react-native';
import { Marker, type MapRef } from '@maplibre/maplibre-react-native';
import { GauteMapAvatar } from './gaute-map-avatar';
import {
  MapCompanion,
  COMPANION_FOOT_ANCHOR,
  COMPANION_MARKER_HEIGHT,
  type CompanionCoordinate,
  type CompanionCamera,
  type CompanionFrame,
  type CompanionVenue,
  type CompanionSize,
} from '@/lib/map-companion';
import { useGaute, useGauteMapVisible, useGauteMapArrival } from '@/lib/gaute-context';
import { gauteTerrain } from '@/lib/gaute-terrain';

export type GauteMapHandle = {
  moving: (camera?: CompanionCamera) => void;
  settled: () => void;
  zooming: (zoom: number) => void;
  walkTo: (coordinate: CompanionCoordinate) => void;
};

/** JS command endpoint; gesture worklets only schedule its bound functions. */
class MapDragCommands {
  private actor?: MapCompanion;
  attach(actor: MapCompanion) {
    this.actor = actor;
  }
  detach(actor: MapCompanion) {
    if (this.actor === actor) this.actor = undefined;
  }
  begin = () => this.actor?.beginDrag();
  move = (x: number, y: number) => this.actor?.dragBy({ x, y });
  end = (x: number, y: number) => this.actor?.endDrag({ x, y });
}

export function GauteMapCompanion({
  map,
  container,
  size,
  zoom,
  venues,
  selected,
  onSelect,
  ref,
}: {
  map: RefObject<MapRef | null>;
  container: RefObject<ViewInstance | null>;
  size: CompanionSize;
  zoom: number;
  venues: CompanionVenue[];
  selected?: string;
  onSelect: (id: string) => void;
  ref?: Ref<GauteMapHandle>;
}) {
  const presence = useGaute();
  const visible = useGauteMapVisible();
  const latestFrame = useRef<CompanionFrame | undefined>(undefined);
  const director = useRef<MapCompanion | null>(null);
  const latest = useRef({ size, onSelect, selected });
  const [frame, setFrame] = useState<CompanionFrame>();
  const [commands] = useState(() => new MapDragCommands());
  const beginDrag = useCallback(() => {
    presence.setPaused(false);
    commands.begin();
  }, [presence, commands]);
  const dragBy = commands.move;
  const endDrag = commands.end;
  const drag = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(6)
        .onStart(() => scheduleOnRN(beginDrag))
        .onUpdate((event) => scheduleOnRN(dragBy, event.translationX, event.translationY))
        .onFinalize((event, success) =>
          scheduleOnRN(endDrag, success ? event.velocityX : 0, success ? event.velocityY : 0),
        ),
    [beginDrag, dragBy, endDrag],
  );
  useEffect(() => {
    latest.current = { size, onSelect, selected };
  }, [size, onSelect, selected]);
  useEffect(() => {
    const actor = new MapCompanion(
      {
        size: () => latest.current.size,
        project: async (coordinate) => {
          if (!map.current) throw new Error('Map is not ready');
          const [x, y] = await map.current.project([coordinate.longitude, coordinate.latitude]);
          return { x, y };
        },
        unproject: async ({ x, y }) => {
          if (!map.current) throw new Error('Map is not ready');
          const [longitude, latitude] = await map.current.unproject([x, y]);
          return { longitude, latitude };
        },
        inspect: (id) => {
          if (id !== latest.current.selected) latest.current.onSelect(id);
        },
        terrain: (coordinate, zoom) => gauteTerrain.sample(coordinate, zoom),
      },
      (next) => {
        presence.rememberMapFrame(next);
        latestFrame.current = next;
        setFrame(next);
      },
      Date.now,
      presence.behavior,
      presence.getMapCoordinate(),
    );
    director.current = actor;
    commands.attach(actor);
    const detach = presence.attachMap(
      async () => {
        const frame = latestFrame.current;
        const view = container.current;
        const nativeMap = map.current;
        if (!frame || !view || !nativeMap) return;
        // Android reparents marker children from an offscreen container. Their
        // native layout is not a reliable screen-space landing measurement.
        const [px, py] = await nativeMap.project([
          frame.coordinate.longitude,
          frame.coordinate.latitude,
        ]);
        return new Promise((resolve) =>
          view.measureInWindow((x, y, width, height) => {
            if (
              width <= 0 ||
              height <= 0 ||
              ![x, y, px, py].every(Number.isFinite) ||
              px < 0 ||
              px > width ||
              py < 0 ||
              py > height
            ) {
              resolve(undefined);
              return;
            }
            resolve({ point: { x: x + px, y: y + py - frame.lift }, frame });
          }),
        );
      },
      (mode) => director.current?.react(mode),
    );
    let alive = true;
    let preferenceChanged = false;
    const reduce = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      preferenceChanged = true;
      actor.setReducedMotion(value);
    });
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (alive && !preferenceChanged) actor.setReducedMotion(value);
      })
      .catch(() => {});
    const lifecycle = AppState.addEventListener('change', (state) => {
      actor.setActive(state === 'active' && presence.mapActive());
      actor.setPaused(presence.getSnapshot().paused);
    });
    const synchronize = () => {
      actor.setActive(
        presence.mapActive() &&
          (AppState.currentState === 'active' || AppState.currentState === null),
      );
      actor.setPaused(presence.getSnapshot().paused);
    };
    const unsubscribe = presence.subscribe(synchronize);
    actor.start();
    actor.setActive(
      presence.mapActive() &&
        (AppState.currentState === 'active' || AppState.currentState === null),
    );
    synchronize();
    return () => {
      alive = false;
      actor.dispose();
      commands.detach(actor);
      detach();
      unsubscribe();
      reduce.remove();
      lifecycle.remove();
      director.current = null;
    };
  }, [map, container, presence, commands]);
  useGauteMapArrival(!!frame);
  useEffect(() => {
    director.current?.configure({ venues, selected, bottomInset: selected ? 176 : 96 });
    void director.current?.refresh();
  }, [venues, selected, size]);
  useEffect(() => {
    director.current?.setZoom(zoom);
  }, [zoom]);
  useImperativeHandle(
    ref,
    () => ({
      moving: (camera) => director.current?.cameraMoving(camera),
      settled: () => director.current?.cameraSettled(),
      zooming: (value) => director.current?.setZoom(value),
      walkTo: (coordinate) => {
        presence.setPaused(false);
        void director.current?.walkTo(coordinate);
      },
    }),
    [presence],
  );
  if (!frame) return null;
  return (
    <Marker
      id="gaute-map-companion"
      lngLat={[frame.coordinate.longitude, frame.coordinate.latitude]}
      anchor="bottom"
      offset={[0, COMPANION_MARKER_HEIGHT - COMPANION_FOOT_ANCHOR]}
      style={{ zIndex: 4 }}
      onPress={(event) => event.stopPropagation()}
    >
      <GestureDetector gesture={drag}>
        <View
          collapsable={false}
          pointerEvents={visible ? 'box-none' : 'none'}
          style={{ opacity: visible ? 1 : 0 }}
        >
          <GauteMapAvatar
            frame={frame}
            onPress={() => {
              if (presence.getSnapshot().paused) presence.setPaused(false);
              else director.current?.interact();
            }}
            onPause={() => presence.togglePause()}
          />
        </View>
      </GestureDetector>
    </Marker>
  );
}
