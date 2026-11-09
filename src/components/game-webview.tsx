import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { WebViewMessageEvent, WebViewNavigation } from 'react-native-webview';
import { WebView } from 'react-native-webview';
import type { GameFrameProps } from './game-frame-props';

// Native: a locked-down WebView, loaded through game-frame.tsx only when the
// installed binary includes react-native-webview. The page's CSP blocks network access; these
// settings also block navigation, new windows, storage, files and location.
// Messages arrive only through ReactNativeWebView.postMessage.
//
// Props stay referentially stable: on Android every new `source` object makes the
// native view reload the page, so re-rendering a screen (typing a name) must not
// rebuild it. `incognito` is not used: on Android it clears every cookie in the
// app, and these pages have no network or storage to clear.
const ORIGINS = ['*'];
// A list, never a string: Android's new-architecture props parser expects an
// array here and aborts the app when it receives "none".
const NO_DATA_DETECTORS: ['none'] = ['none'];
const blockNavigation = (request: WebViewNavigation) => request.url === 'about:blank';
const hiddenStyle = { width: 1, height: 1, opacity: 0 } as const;
const hiddenContainer = { position: 'absolute', width: 1, height: 1, opacity: 0 } as const;
export default function GameWebView({
  html,
  label,
  background,
  onMessage,
  hidden,
  ref,
}: GameFrameProps) {
  // The package's default generic (`undefined`) makes every prop `never`.
  const view = useRef<WebView<object>>(null);
  // A crashed or reclaimed web process reloads; the game then asks for state again.
  const [generation, setGeneration] = useState(0);
  const source = useMemo(() => ({ html, baseUrl: 'about:blank' }), [html]);
  const style = useMemo(
    () => (hidden ? hiddenStyle : { flex: 1, backgroundColor: background }),
    [hidden, background],
  );
  const handler = useRef(onMessage);
  useEffect(() => {
    handler.current = onMessage;
  }, [onMessage]);
  const receive = useCallback(
    (event: WebViewMessageEvent) => handler.current(event.nativeEvent.data),
    [],
  );
  const reload = useCallback(() => setGeneration((value) => value + 1), []);
  useImperativeHandle(
    ref,
    () => ({
      send: (message) =>
        view.current?.injectJavaScript(
          `window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(JSON.stringify(message))}}));true;`,
        ),
    }),
    [],
  );
  return (
    <WebView<object>
      key={generation}
      ref={view}
      source={source}
      originWhitelist={ORIGINS}
      onShouldStartLoadWithRequest={blockNavigation}
      onMessage={receive}
      onRenderProcessGone={reload}
      onContentProcessDidTerminate={reload}
      accessibilityLabel={label}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      javaScriptEnabled
      domStorageEnabled={false}
      cacheEnabled={false}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      allowsLinkPreview={false}
      allowsBackForwardNavigationGestures={false}
      setSupportMultipleWindows={false}
      javaScriptCanOpenWindowsAutomatically={false}
      geolocationEnabled={false}
      mediaPlaybackRequiresUserAction
      thirdPartyCookiesEnabled={false}
      sharedCookiesEnabled={false}
      mixedContentMode="never"
      textZoom={100}
      // Native feel: no bounce, zoom, inset shifts, link detection or pull-to-refresh.
      bounces={false}
      overScrollMode="never"
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      pullToRefreshEnabled={false}
      setBuiltInZoomControls={false}
      setDisplayZoomControls={false}
      dataDetectorTypes={NO_DATA_DETECTORS}
      allowsInlineMediaPlayback
      hideKeyboardAccessoryView
      showsHorizontalScrollIndicator={false}
      webviewDebuggingEnabled={__DEV__}
      style={style}
      containerStyle={hidden ? hiddenContainer : undefined}
    />
  );
}
