import React from 'react';
import { View } from 'react-native';
import { useTranslation } from '@/lib/language';
import { EmptyState } from './screen';
import { Button } from './ui/button';
import { Text } from './ui/text';

type Load<P> = () => Promise<{ default: React.ComponentType<P> }>;

/**
 * A lazily downloaded component that can try its download again.
 *
 * React.lazy remembers a failed import for good, so after one dropped
 * connection (or a deploy that replaced the chunk) the feature would stay
 * broken until the whole app reloads. Expo's chunk loader already forgets a
 * failed script; `reset()` starts a fresh React.lazy after a failure.
 */
export function retryableLazy<P extends object>(load: Load<P>) {
  let failed = false;
  const start = () =>
    React.lazy(() =>
      load().catch((error: unknown) => {
        failed = true;
        throw error;
      }),
    );
  let Current = start();
  function RetryableLazy(props: P) {
    return <Current {...props} />;
  }
  return Object.assign(RetryableLazy, {
    reset() {
      if (!failed) return;
      failed = false;
      Current = start();
    },
  });
}

/**
 * Keeps a failed lazy feature (a map, Tonight) inside its own area with a
 * Retry, while navigation and the rest of the app keep working.
 */
export class LazyFeatureBoundary extends React.Component<
  { retry: () => void; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error('A lazily loaded feature failed', error);
  }
  private retry = () => {
    this.props.retry();
    this.setState({ failed: false });
  };
  render() {
    return this.state.failed ? <LazyFeatureError onRetry={this.retry} /> : this.props.children;
  }
}

function LazyFeatureError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <View className="flex-1 items-center justify-center p-4">
      <EmptyState
        title={t('This part of Gaute couldn’t load')}
        description={t('Check your connection and try again.')}
      >
        <Button variant="outline" size="sm" onPress={onRetry}>
          <Text>{t('Retry')}</Text>
        </Button>
      </EmptyState>
    </View>
  );
}
