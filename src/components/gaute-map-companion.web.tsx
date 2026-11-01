import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Marker, type Map, type MapMouseEvent } from 'maplibre-gl';
import {
  MapCompanion,
  COMPANION_MARKER_WIDTH,
  COMPANION_MARKER_HEIGHT,
  COMPANION_FOOT_ANCHOR,
  type CompanionFrame,
  type CompanionVenue,
} from '@/lib/map-companion';
import { GauteMapAvatar } from './gaute-map-avatar';
import { useGaute, useGauteMapVisible, useGauteMapArrival } from '@/lib/gaute-context';
import { attachPointerDrag } from '@gaute/companion-engine/web';
import { gauteTerrain } from '@/lib/gaute-terrain';

export function GauteMapCompanion({
  map,
  venues,
  selected,
  onSelect,
}: {
  map: Map;
  venues: CompanionVenue[];
  selected?: string;
  onSelect: (id: string) => void;
}) {
  const presence = useGaute();
  const mapVisible = useGauteMapVisible();
  const [element] = useState(() => {
    if (typeof document === 'undefined') return null;
    const node = document.createElement('div');
    node.style.pointerEvents = 'none';
    return node;
  });
  const [frame, setFrame] = useState<CompanionFrame>();
  const director = useRef<MapCompanion | null>(null);
  const latest = useRef({ selected, onSelect });
  useEffect(() => {
    latest.current = { selected, onSelect };
  }, [selected, onSelect]);
  useEffect(() => {
    if (!element) return;
    const describeBehavior = () => {
      const state = presence.behavior.getSnapshot();
      element.setAttribute('data-gaute-behavior', state.phase);
      element.setAttribute('data-gaute-owner', state.owner);
      element.setAttribute('data-gaute-token', String(state.token));
    };
    describeBehavior();
    return presence.behavior.subscribe(describeBehavior);
  }, [element, presence]);
  useEffect(() => {
    if (!element) return;
    Object.assign(element.style, {
      width: COMPANION_MARKER_WIDTH + 'px',
      height: COMPANION_MARKER_HEIGHT + 'px',
      zIndex: '610',
    });
    const stopClick = (event: MouseEvent) => event.stopPropagation();
    element.addEventListener('click', stopClick);
    const marker = new Marker({
      element,
      anchor: 'top-left',
      offset: [-COMPANION_MARKER_WIDTH / 2, -COMPANION_FOOT_ANCHOR],
      subpixelPositioning: true,
    })
      .setLngLat(map.getCenter())
      .addTo(map);
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    let zoomAnimating = false;
    let lastDraw: CompanionFrame | undefined;
    let avatarButton: HTMLElement | null = null;
    const detach = presence.attachMap(
      () => {
        const button = element.querySelector<HTMLElement>('[data-testid="gaute-map-companion"]');
        if (!button || !lastDraw) return;
        const box = button.getBoundingClientRect();
        if (!box.width || !box.height) return;
        return { point: { x: box.x + box.width / 2, y: box.bottom }, frame: lastDraw };
      },
      (mode) => director.current?.react(mode),
    );
    const actor = new MapCompanion(
      {
        size: () => {
          const container = map.getContainer();
          return { width: container.clientWidth, height: container.clientHeight };
        },
        project: (coordinate) => map.project([coordinate.longitude, coordinate.latitude]),
        unproject: (pixel) => {
          const at = map.unproject([pixel.x, pixel.y]);
          return { latitude: at.lat, longitude: at.lng };
        },
        inspect: (id) => {
          if (id !== latest.current.selected) latest.current.onSelect(id);
        },
        terrain: (coordinate, zoom) => gauteTerrain.sample(coordinate, zoom),
      },
      (next) => {
        presence.rememberMapFrame(next);
        element.setAttribute('data-gaute-terrain', next.terrain ?? 'unknown');
        element.setAttribute('data-gaute-mode', next.mode);
        element.setAttribute('data-gaute-latitude', String(next.coordinate.latitude));
        element.setAttribute('data-gaute-longitude', String(next.coordinate.longitude));
        // A consistent layer prevents pins clipping his hat or glass mid-animation.
        const previous = lastDraw;
        if (
          !previous ||
          previous.coordinate.latitude !== next.coordinate.latitude ||
          previous.coordinate.longitude !== next.coordinate.longitude
        ) {
          const icon = marker.getElement();
          const position = map.project([next.coordinate.longitude, next.coordinate.latitude]);
          if (icon && !zoomAnimating) {
            const prior =
              previous &&
              map.project([previous.coordinate.longitude, previous.coordinate.latitude]);
            const discontinuity =
              !prior || Math.hypot(prior.x - position.x, prior.y - position.y) > 96 || next.paused;
            icon.style.transition =
              preference.matches || discontinuity ? 'none' : 'transform 50ms linear';
          }
          marker.setLngLat([next.coordinate.longitude, next.coordinate.latitude]);
        }
        if (!avatarButton) {
          avatarButton = element.querySelector<HTMLElement>('[data-testid="gaute-map-companion"]');
          if (avatarButton)
            avatarButton.style.transition = preference.matches ? 'none' : 'transform 50ms linear';
        }
        if (avatarButton && (!previous || previous.lift !== next.lift)) {
          // An interrupted jump must land immediately before an idle/paused pose.
          avatarButton.style.transition =
            preference.matches || next.mode !== 'jump' ? 'none' : 'transform 50ms linear';
          avatarButton.style.transform = `translateY(${-next.lift}px)`;
        }
        // The compositor interpolates movement between actor ticks; React only changes poses,
        // labels and touch semantics, rather than reconciling the avatar each tick.
        if (
          !previous ||
          previous.mode !== next.mode ||
          previous.frame !== next.frame ||
          previous.facing !== next.facing ||
          previous.spriteSize !== next.spriteSize ||
          previous.venue !== next.venue ||
          previous.paused !== next.paused
        )
          setFrame(next);
        lastDraw = next;
      },
      Date.now,
      presence.behavior,
      presence.getMapCoordinate(),
    );
    const icon = marker.getElement();
    const smoothMotion = () => {
      if (icon)
        icon.style.transition = preference.matches
          ? 'none'
          : zoomAnimating
            ? ''
            : 'transform 50ms linear';
    };
    const zoomStart = () => {
      zoomAnimating = true;
      actor.cameraAnimationStarted();
      // Let the renderer keep marker transforms synchronized with its camera.
      if (icon) icon.style.transition = preference.matches ? 'none' : '';
    };
    const zoomEnd = () => {
      zoomAnimating = false;
      smoothMotion();
    };
    smoothMotion();
    director.current = actor;
    // Handle holds on the marker without competing with map drag gestures.
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    let held = false;
    let pressedAt: { x: number; y: number; pointerId: number } | undefined;
    const release = () => {
      clearTimeout(holdTimer);
      pressedAt = undefined;
    };
    const cancel = () => {
      release();
      held = false;
    };
    const pointerChanged = (event: PointerEvent) => {
      if (!event.isPrimary || !(event.target instanceof Node) || !element.contains(event.target))
        cancel();
    };
    const press = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return;
      release();
      held = false;
      pressedAt = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
      holdTimer = setTimeout(() => {
        held = true;
        presence.togglePause();
      }, 550);
    };
    const drag = (event: PointerEvent) => {
      if (
        pressedAt &&
        (event.pointerId !== pressedAt.pointerId ||
          Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y) > 6)
      )
        release();
    };
    const suppressHeldClick = (event: MouseEvent) => {
      if (!held) return;
      held = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    element.addEventListener('pointerdown', press);
    element.addEventListener('click', suppressHeldClick, true);
    window.addEventListener('pointermove', drag);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('pointerdown', pointerChanged, true);
    window.addEventListener('blur', cancel);
    const moving = () => {
      const center = map.getCenter();
      actor.cameraMoving({
        center: [center.lng, center.lat],
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
      });
    };
    const zooming = () => actor.setZoom(map.getZoom());
    const settled = () => actor.cameraSettled();
    const resized = () => {
      void actor.refresh();
    };
    const clicked = (event: MapMouseEvent) => {
      if (presence.getSnapshot().paused) return;
      void actor.walkTo({ latitude: event.lngLat.lat, longitude: event.lngLat.lng });
    };
    const visibility = () => {
      if (document.hidden) {
        cancel();
        // Stop compositor motion as well as the director's JavaScript timer.
        if (icon) icon.style.transition = 'none';
        if (avatarButton) {
          avatarButton.style.transition = 'none';
          avatarButton.style.transform = 'translateY(0px)';
        }
      }
      actor.setPaused(presence.getSnapshot().paused);
      actor.setActive(!document.hidden && presence.mapActive());
    };
    const reduce = () => {
      actor.setReducedMotion(preference.matches);
      smoothMotion();
      if (avatarButton)
        avatarButton.style.transition = preference.matches ? 'none' : 'transform 50ms linear';
    };
    for (const event of ['movestart', 'zoomstart', 'move'] as const) map.on(event, moving);
    map.on('zoom', zooming);
    map.on('zoomstart', zoomStart);
    map.on('zoomend', zoomEnd);
    for (const event of ['moveend', 'zoomend'] as const) map.on(event, settled);
    map.on('resize', resized);
    map.on('click', clicked);
    document.addEventListener('visibilitychange', visibility);
    preference.addEventListener('change', reduce);
    const unsubscribe = presence.subscribe(visibility);
    zooming();
    actor.start();
    reduce();
    visibility();
    return () => {
      release();
      element.removeEventListener('pointerdown', press);
      element.removeEventListener('click', suppressHeldClick, true);
      window.removeEventListener('pointermove', drag);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('pointerdown', pointerChanged, true);
      window.removeEventListener('blur', cancel);
      actor.dispose();
      detach();
      unsubscribe();
      director.current = null;
      for (const event of ['movestart', 'zoomstart', 'move'] as const) map.off(event, moving);
      map.off('zoom', zooming);
      map.off('zoomstart', zoomStart);
      map.off('zoomend', zoomEnd);
      for (const event of ['moveend', 'zoomend'] as const) map.off(event, settled);
      map.off('resize', resized);
      map.off('click', clicked);
      document.removeEventListener('visibilitychange', visibility);
      preference.removeEventListener('change', reduce);
      element.removeEventListener('click', stopClick);
      marker.remove();
    };
  }, [map, element, presence]);
  useEffect(() => {
    element?.style.setProperty('visibility', mapVisible ? 'visible' : 'hidden');
  }, [element, mapVisible]);
  useGauteMapArrival(!!frame);
  const hasFrame = !!frame;
  useEffect(() => {
    const button = element?.querySelector<HTMLElement>('[data-testid="gaute-map-companion"]');
    if (!button || !hasFrame) return;
    let origin = { x: 0, y: 0 };
    return attachPointerDrag(button, {
      begin: (point) => {
        origin = point;
        presence.setPaused(false);
      },
      activate: () => director.current?.beginDrag(),
      move: (point) => director.current?.dragBy({ x: point.x - origin.x, y: point.y - origin.y }),
      release: (point, velocity) => {
        director.current?.dragBy({ x: point.x - origin.x, y: point.y - origin.y });
        director.current?.endDrag(velocity);
      },
    });
  }, [element, hasFrame, presence]);
  useEffect(() => {
    director.current?.configure({ venues, selected, bottomInset: selected ? 176 : 96 });
  }, [venues, selected]);
  if (!element || !frame) return null;
  return createPortal(
    <GauteMapAvatar
      frame={frame}
      externalLift
      onPress={() => {
        if (presence.getSnapshot().paused) presence.setPaused(false);
        else director.current?.interact();
      }}
    />,
    element,
  );
}
