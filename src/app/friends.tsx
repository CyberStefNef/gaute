import { useEffect } from 'react';
import { useAppNavigation } from '@/lib/use-app-navigation';

/** Keep old Friends links pointed at the people view. */
export default function Friends() {
  const navigation = useAppNavigation();
  useEffect(() => {
    navigation.open('/community?section=friends', 'replace');
  }, [navigation]);
  return null;
}
