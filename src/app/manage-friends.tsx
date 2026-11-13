import { copyText } from '@/lib/clipboard';
import { PersonAvatar } from '@/components/person-avatar';
import { useState } from 'react';
import { View } from 'react-native';
import type { Id } from '../../convex/_generated/dataModel';
import QRCode from 'react-native-qrcode-svg';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { socialInviteLink } from '@/lib/social-links';
import { shareLink } from '@/lib/link-actions';
import { useTranslation } from '@/lib/language';
import { EmptyState, Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { PlanOptions } from '@/components/plan-options';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { Icon } from '@/components/ui/icon';
import MoreHorizontal from 'lucide-react-native/icons/ellipsis';
import Shield from 'lucide-react-native/icons/shield';
import UserPlus from 'lucide-react-native/icons/user-plus';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { api } from '../../convex/_generated/api';
import type { FunctionReturnType } from 'convex/server';
import { useAppNavigation } from '@/lib/use-app-navigation';

export default function Friends() {
  return <FriendList />;
}
function FriendList() {
  const navigation = useAppNavigation();
  const { backend } = useSocial(),
    { t } = useTranslation();
  const friends = useSocialQuery(api.social.friends, {});
  const [showInvite, setShowInvite] = useState(false);
  const [confirming, setConfirming] = useState<{
    action: 'remove' | 'block';
    id: Id<'people'>;
    name: string;
  }>();
  const me = useSocialQuery(api.people.me, {});
  const [invite, setInvite] = useState<FunctionReturnType<
    typeof api.social.createFriendInvite
  > | null>(null);
  const [link, setLink] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const invitationMessage = t('Add me as a friend on Gaute!');
  const invitationText = `${invitationMessage}\n\n${link}`;
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Action unavailable.');
    } finally {
      setBusy(false);
    }
  }
  function openInvite() {
    setShowInvite(true);
    if (link || busy || !backend) return;
    void run(async () => {
      const value = await backend.mutation(api.social.createFriendInvite, {});
      setInvite(value);
      setLink(socialInviteLink('friend', value.inviteId, value.token));
    });
  }
  return (
    <Screen>
      <ScreenHeader
        title={t('Manage friends')}
        fallback="/community"
        action={
          <>
            <Button
              size="icon"
              variant="ghost"
              accessibilityLabel={t('Invite a friend')}
              disabled={!backend || busy || !me.data?.displayName}
              onPress={openInvite}
            >
              <Icon as={UserPlus} size={22} />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              accessibilityLabel={t('Safety and blocked people')}
              onPress={() => navigation.open('/social-safety')}
            >
              <Icon as={Shield} size={22} />
            </Button>
          </>
        }
      />
      <ScreenScroll>
        <SocialEntry>
          {showInvite ? (
            <PlanOptions
              title={t('Invite a friend')}
              close={() => {
                if (!busy) setShowInvite(false);
              }}
            >
              <View className="gap-3">
                {link ? (
                  <>
                    <Text>{invitationMessage}</Text>
                    <Text className="text-sm text-muted-foreground">
                      {t('Reusable invitation · expires in 7 days')}
                    </Text>
                    <View
                      accessible
                      accessibilityLabel={t('Friend invitation QR code')}
                      className="self-center rounded-xl bg-white p-3"
                    >
                      <QRCode value={link} size={180} />
                    </View>
                    <View className="flex-row flex-wrap justify-center gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onPress={() =>
                          void run(async () => {
                            if (
                              !(await shareLink(
                                link,
                                t('Friend invitation on Gaute'),
                                invitationMessage,
                              ))
                            )
                              await copyText(invitationText);
                          })
                        }
                      >
                        <Text>{t('Share invitation')}</Text>
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onPress={() => void run(() => copyText(invitationText))}
                      >
                        <Text>{t('Copy invitation')}</Text>
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onPress={() =>
                          void run(async () => {
                            if (invite?.inviteId)
                              await backend!.mutation(api.social.revokeFriendInvite, {
                                inviteId: invite.inviteId,
                              });
                            setLink('');
                            setInvite(null);
                            setShowInvite(false);
                          })
                        }
                      >
                        <Text>{t('Revoke invitation')}</Text>
                      </Button>
                    </View>
                  </>
                ) : null}
              </View>
              {busy && !link ? <Text>{t('Loading…')}</Text> : null}
              {error ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
            </PlanOptions>
          ) : null}
          {error || friends.error ? (
            <Text accessibilityRole="alert">{t(error || friends.error)}</Text>
          ) : null}
          {friends.data === undefined && !friends.error ? <Text>{t('Loading…')}</Text> : null}
          {friends.data?.length === 0 ? (
            <EmptyState
              title={t('No friends yet')}
              description={t('Send a link or show a QR code to connect with a friend.')}
              icon={<Icon as={UserPlus} size={24} className="text-primary" />}
            >
              <Button disabled={!backend || busy || !me.data?.displayName} onPress={openInvite}>
                <Text>{t('Invite a friend')}</Text>
              </Button>
            </EmptyState>
          ) : null}
          <View>
            {friends.data?.map((friend) => (
              <View
                key={friend.id}
                className="min-h-14 flex-row items-center justify-between gap-3 border-b border-border py-1"
              >
                <PersonAvatar name={friend.displayName} />
                <View className="min-w-0 flex-1 gap-1">
                  <Text numberOfLines={1} className="font-semibold">
                    {friend.displayName}
                  </Text>
                  {friend.muted ? (
                    <Text className="text-sm text-muted-foreground">{t('Muted')}</Text>
                  ) : null}
                </View>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      accessibilityLabel={t('Options for %{v0}', { v0: friend.displayName })}
                    >
                      <Icon as={MoreHorizontal} size={22} />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem
                      disabled={busy}
                      onPress={() =>
                        void run(() =>
                          backend!.mutation(api.social.setMute, {
                            otherId: friend.id,
                            muted: !friend.muted,
                          }),
                        )
                      }
                    >
                      <Text>{t(friend.muted ? 'Unmute' : 'Mute activity')}</Text>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={busy}
                      onPress={() =>
                        setConfirming({
                          action: 'remove',
                          id: friend.id,
                          name: friend.displayName,
                        })
                      }
                    >
                      <Text>{t('Remove friend')}</Text>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      destructive
                      disabled={busy}
                      onPress={() =>
                        setConfirming({ action: 'block', id: friend.id, name: friend.displayName })
                      }
                    >
                      <Text>{t('Block')}</Text>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </View>
            ))}
          </View>
          {confirming ? (
            <PlanOptions
              title={t(
                confirming.action === 'block' ? 'Block %{name}?' : 'Remove %{name} as a friend?',
                { name: confirming.name },
              )}
              close={() => setConfirming(undefined)}
            >
              <View className="flex-row items-center justify-between gap-2">
                <Button variant="outline" onPress={() => setConfirming(undefined)}>
                  <Text>{t('Cancel')}</Text>
                </Button>
                <Button
                  variant="destructive"
                  disabled={busy}
                  onPress={() => {
                    const { action, id, name } = confirming;
                    setConfirming(undefined);
                    void run(() =>
                      action === 'block'
                        ? backend!.mutation(api.social.setBlock, {
                            otherId: id,
                            blocked: true,
                            label: name,
                          })
                        : backend!.mutation(api.social.removeFriend, { otherId: id }),
                    );
                  }}
                >
                  <Text>{t(confirming.action === 'block' ? 'Block' : 'Remove friend')}</Text>
                </Button>
              </View>
            </PlanOptions>
          ) : null}
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
