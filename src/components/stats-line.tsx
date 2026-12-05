import { Fragment } from 'react';
import { Text } from './ui/text';

/** "3 bars · 1 h 20 · 1.2 km" on one line: the numbers stand out, the units stay quiet. */
export function StatsLine({ parts }: { parts: { value: string; unit?: string }[] }) {
  return (
    <Text className="text-sm text-muted-foreground">
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index ? ' · ' : ''}
          <Text className="text-sm font-semibold text-foreground">{part.value}</Text>
          {part.unit ? ' ' + part.unit : ''}
        </Fragment>
      ))}
    </Text>
  );
}
