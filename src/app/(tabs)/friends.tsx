import { ScreenScroll } from '@/components/screen';
import { SafeAreaView } from '@/components/ui/safe-area';
import { CompanionSurfaceScope } from '@gaute/companion-engine/react-native';
import { webAttributes } from '@/lib/web-attributes';
import { FriendsHub } from '@/components/friends-hub';
import { FriendsHeader } from '@/components/friends-navigation';

export default function Friends() {
  return (
    <CompanionSurfaceScope scope="friends">
      <SafeAreaView
        edges={['top', 'left', 'right']}
        className="flex-1 bg-background"
        {...webAttributes({ companionScope: 'friends' })}
      >
        <FriendsHeader />
        <ScreenScroll companionScope="friends">
          <FriendsHub />
        </ScreenScroll>
      </SafeAreaView>
    </CompanionSurfaceScope>
  );
}
