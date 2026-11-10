import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import {
  AppState,
  type GestureResponderEvent,
  PixelRatio,
  View,
  useWindowDimensions,
} from 'react-native';
import { Canvas, type CanvasRef } from 'react-native-webgpu';
import { NoToneMapping, PCFShadowMap, WebGPURenderer } from 'three/webgpu';
import { sceneGestures } from '../lib/game-3d/scene3d-gestures';
import { boundSceneViewport } from '../lib/game-scene3d-host';
import { createSceneWorld } from '../lib/game-3d/scene3d-core';
import type { SceneCommand, SceneReply, SceneRect } from '../lib/game-3d/scene3d-protocol';
export type NativeSceneHandle = { receive: (command: SceneCommand) => void };
type World = ReturnType<typeof createSceneWorld>;
type Engine = {
  world: World;
  renderer: WebGPURenderer;
  resize: (rect: SceneRect) => void;
  dispose: () => void;
};

/** Only validated scene data reaches this component; game JavaScript stays in its WebView. */
export default function GameScene3d({
  ref,
  send,
}: {
  ref?: Ref<NativeSceneHandle>;
  send: (reply: SceneReply) => void;
}) {
  const window = useWindowDimensions();
  const bounds = useRef(window);
  bounds.current = window;
  const bounded = (rect: SceneRect) => boundSceneViewport(rect, bounds.current);
  const canvas = useRef<CanvasRef>(null);
  const [visible, setVisible] = useState(true);
  const shown = useRef(true);
  const [viewport, setViewport] = useState<{ scene: string; rect: SceneRect } | null>(null);
  const current = useRef(viewport);
  current.current = viewport;
  const engine = useRef<Engine | null>(null);
  const waiting = useRef<{ resolve: (engine: Engine) => void; reject: (e: Error) => void } | null>(
    null,
  );
  const session = useRef<string | null>(null);
  const queue = useRef(Promise.resolve());
  const queued = useRef(0);
  const output = useRef(send);
  output.current = send;
  const close = () => {
    waiting.current?.reject(Error('Scene disposed'));
    waiting.current = null;
    engine.current?.dispose();
    engine.current = null;
    session.current = null;
    setViewport(null);
  };
  useImperativeHandle(
    ref,
    () => ({
      receive(command) {
        if (queued.current >= 32) {
          output.current({
            scene3d: 1,
            scene: command.scene,
            type: 'result',
            request: command.request,
            ok: false,
            reason: 'Too many queued 3D commands',
          });
          return;
        }
        queued.current++;
        queue.current = queue.current
          .then(async () => {
            if (command.type === 'open') {
              if (session.current) throw Error('Only one native scene is supported');
              session.current = command.scene;
              shown.current = true;
              setVisible(true);
              const initialized = new Promise<Engine>((resolve, reject) => {
                waiting.current = { resolve, reject };
              });
              setViewport({ scene: command.scene, rect: bounded(command.rect) });
              const timer = setTimeout(
                () => waiting.current?.reject(Error('Native 3D initialization timed out')),
                3000,
              );
              try {
                await initialized;
              } catch (error) {
                close();
                throw error;
              } finally {
                clearTimeout(timer);
                waiting.current = null;
              }
            } else {
              if (session.current !== command.scene) throw Error('Unknown native scene');
              if (command.type === 'dispose') close();
              else if (command.type === 'visible') {
                shown.current = command.visible;
                setVisible(command.visible);
              } else if (command.type === 'rect') {
                setViewport({ scene: command.scene, rect: bounded(command.rect) });
                engine.current?.resize(bounded(command.rect));
              } else if (command.type === 'load')
                await engine.current?.world.load(command.id, command.model);
              else if (command.type === 'colors')
                engine.current?.world.setColors(command.model, command.rgba);
              else if (command.type === 'camera') engine.current?.world.setCamera(command.camera);
              else engine.current?.world.update(command.state);
            }
            output.current({
              scene3d: 1,
              scene: command.scene,
              type: 'result',
              request: command.request,
              ok: true,
            });
          })
          .catch((error) =>
            output.current({
              scene3d: 1,
              scene: command.scene,
              type: 'result',
              request: command.request,
              ok: false,
              reason: String(error instanceof Error ? error.message : error).slice(0, 200),
            }),
          )
          .finally(() => {
            queued.current--;
          });
      },
    }),
    [],
  );
  useEffect(() => {
    if (!viewport) return;
    let cancelled = false,
      local: Engine | undefined;
    const start = async () => {
      // Fabric may commit the Canvas one frame after the containing view.
      let context = canvas.current?.getContext('webgpu');
      for (let attempts = 0; !context && attempts < 30 && !cancelled; attempts++) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        context = canvas.current?.getContext('webgpu');
      }
      if (cancelled) return;
      if (!context) throw Error('Native WebGPU canvas unavailable');
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'low-power' });
      if (!adapter) throw Error('This device has no WebGPU adapter');
      const device = await adapter.requestDevice();
      if (cancelled) {
        device.destroy();
        return;
      }
      const renderer = new WebGPURenderer({
        canvas: context.canvas as unknown as HTMLCanvasElement,
        context: context as unknown as GPUCanvasContext,
        device,
        antialias: true,
      });
      const world = createSceneWorld(async (bytes) => createImageBitmap(bytes));
      let dead = false;
      const stopLoop = () => {
        // Three also awaits init when stopping. Failed initialization must not
        // turn cleanup into an unhandled rejection before browser fallback.
        void renderer.setAnimationLoop(null).catch(() => {});
      };
      const resize = (rect: SceneRect) => {
        const ratio = Math.min(
          1.5,
          PixelRatio.get(),
          Math.sqrt(2500000 / (rect.width * rect.height)),
        );
        context!.canvas.width = Math.max(1, Math.round(rect.width * ratio));
        context!.canvas.height = Math.max(1, Math.round(rect.height * ratio));
        renderer.setPixelRatio(ratio);
        renderer.setSize(rect.width, rect.height, false);
        world.resize(rect.width, rect.height);
      };
      const fail = (reason: string) => {
        if (dead || cancelled) return;
        stopLoop();
        output.current({
          scene3d: 1,
          scene: viewport.scene,
          type: 'error',
          reason: reason.slice(0, 200),
        });
      };
      const gpuError = () => fail('3D GPU error. Reload this game.');
      device.addEventListener('uncapturederror', gpuError);
      void device.lost.then(() => fail('3D GPU device lost. Reload this game.'));
      const dispose = () => {
        if (dead) return;
        dead = true;
        stopLoop();
        device.removeEventListener('uncapturederror', gpuError);
        world.dispose();
        void renderer
          .dispose()
          .catch(() => {})
          .finally(() => device.destroy());
      };
      local = { world, renderer, resize, dispose };
      try {
        await renderer.init();
      } catch (error) {
        dispose();
        throw error;
      }
      if (cancelled) {
        dispose();
        return;
      }
      renderer.toneMapping = NoToneMapping;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = PCFShadowMap;
      resize(current.current?.rect ?? viewport.rect);
      let last = 0;
      await renderer.setAnimationLoop((time) => {
        if (dead) return;
        const delta = last ? Math.min(0.05, Math.max(0, (time - last) / 1000)) : 0;
        last = time;
        if (AppState.currentState !== 'active' || !shown.current) return;
        try {
          world.tick(delta);
          renderer.render(world.scene, world.camera);
          context!.present();
        } catch (error) {
          fail(String(error instanceof Error ? error.message : error));
        }
      });
      engine.current = local;
      waiting.current?.resolve(local);
    };
    void start().catch((error) => {
      if (!cancelled)
        waiting.current?.reject(error instanceof Error ? error : Error(String(error)));
    });
    return () => {
      cancelled = true;
      local?.dispose();
      if (engine.current === local) engine.current = null;
    };
    // Moving/resizing a viewport must not create a new GPU device.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewport?.scene]);
  useEffect(
    () => () => {
      waiting.current?.reject(Error('Game closed'));
      engine.current?.dispose();
      engine.current = null;
    },
    [],
  );
  const touchGesture = useRef(
    sceneGestures((gesture) => {
      if (session.current)
        output.current({ scene3d: 1, scene: session.current, type: 'gesture', gesture });
    }),
  );
  const touches = (event: GestureResponderEvent) =>
    event.nativeEvent.touches.map((p) => ({ x: p.pageX, y: p.pageY }));
  if (!viewport) return null;
  const { rect, scene } = viewport;
  return (
    <View
      pointerEvents={visible ? 'auto' : 'none'}
      style={{
        opacity: visible ? 1 : 0,
        position: 'absolute',
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        overflow: 'hidden',
      }}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(event) => touchGesture.current.start(touches(event))}
      onResponderStart={(event) => touchGesture.current.start(touches(event))}
      onResponderMove={(event) =>
        touchGesture.current.move(touches(event), rect.width, rect.height)
      }
      onResponderEnd={(event) => {
        if (event.nativeEvent.touches.length) touchGesture.current.end(touches(event));
      }}
      onResponderTerminate={() => touchGesture.current.end([])}
      onResponderRelease={(event) => {
        if (!touchGesture.current.end([])) return;
        const pick = engine.current?.world.pick(
          (event.nativeEvent.locationX / rect.width) * 2 - 1,
          1 - (event.nativeEvent.locationY / rect.height) * 2,
        );
        if (pick) output.current({ scene3d: 1, scene, type: 'pick', pick });
      }}
    >
      <Canvas
        ref={canvas}
        pointerEvents="none"
        style={{ flex: 1 }}
        android={{ backingView: 'TextureView', opaque: true }}
      />
    </View>
  );
}
