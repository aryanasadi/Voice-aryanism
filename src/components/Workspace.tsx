import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crown,
  Edit3,
  Hash,
  Headphones,
  Lock,
  LockOpen,
  Menu,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Moon,
  PhoneOff,
  Pin,
  Plus,
  Reply,
  Search,
  Send,
  Server,
  Settings,
  Shield,
  SmilePlus,
  Sun,
  Trash2,
  Users,
  Video,
  VideoOff,
  Volume2,
  X,
} from 'lucide-react';
import type {
  Channel,
  ChatMessage,
  SafeUser,
  SubscriptionPlan,
  VoiceParticipant,
} from '../types';
import { apiFetch, formatTimeShort, getAuthToken } from '../lib/api';
import { createProcessedAudioPipeline, type ProcessedAudioPipeline } from '../lib/audioEngine';
import { BrandMark } from './BrandMark';
import { ChannelModal } from './ChannelModal';
import { SettingsModal } from './SettingsModal';

interface MemberDirectoryItem {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'user';
  avatarUrl?: string;
  bio: string;
  status: string;
  premium: boolean;
}

interface WorkspaceProps {
  user: SafeUser;
  isPremium: boolean;
  plans: SubscriptionPlan[];
  isDark: boolean;
  onToggleTheme: () => void;
  onUserUpdated: (user: SafeUser, isPremium: boolean) => void;
  onOpenAdmin: () => void;
  onOpenDeployGuide: () => void;
  onOpenCheckout: (plan: SubscriptionPlan) => void;
  onLogout: () => void;
  refreshSignal: number;
}

const QUICK_REACTIONS = ['💚', '👍', '🔥', '😂', '👏', '🎯'];
const ICE_SERVERS: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }],
};

function renderSafeMessageContent(content: string): React.ReactNode {
  // Splits fenced code blocks safely into React nodes (never uses dangerouslySetInnerHTML)
  const parts = content.split(/(```[\s\S]*?```)/g);
  return parts.map((part, i) => {
    if (part.startsWith('```') && part.endsWith('```')) {
      const inner = part.slice(3, -3).replace(/^[a-zA-Z0-9_-]+\n/, '');
      return (
        <pre
          key={i}
          dir="ltr"
          className="my-2 overflow-x-auto rounded-xl border border-slate-200 bg-slate-950 p-3 font-mono text-xs leading-5 text-emerald-300 dark:border-white/10"
        >
          <code>{inner}</code>
        </pre>
      );
    }
    const inlineParts = part.split(/(`[^`\n]+`)/g);
    return (
      <span key={i} className="whitespace-pre-wrap break-words">
        {inlineParts.map((seg, j) =>
          seg.startsWith('`') && seg.endsWith('`') ? (
            <code
              key={j}
              dir="ltr"
              className="mx-0.5 rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[12px] text-emerald-800 dark:bg-white/10 dark:text-emerald-300"
            >
              {seg.slice(1, -1)}
            </code>
          ) : (
            <React.Fragment key={j}>{seg}</React.Fragment>
          )
        )}
      </span>
    );
  });
}

export function Workspace({
  user,
  isPremium,
  plans,
  isDark,
  onToggleTheme,
  onUserUpdated,
  onOpenAdmin,
  onOpenDeployGuide,
  onOpenCheckout,
  onLogout,
  refreshSignal,
}: WorkspaceProps) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [members, setMembers] = useState<MemberDirectoryItem[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [voiceParticipants, setVoiceParticipants] = useState<VoiceParticipant[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [showPinnedOnly, setShowPinnedOnly] = useState(false);
  const [showMembers, setShowMembers] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showCreateChannel, setShowCreateChannel] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'profile' | 'voice' | 'appearance' | 'billing'>('profile');
  const [typingLabel, setTypingLabel] = useState('');
  const [errorBanner, setErrorBanner] = useState('');
  const [reactionPickerId, setReactionPickerId] = useState<string | null>(null);

  // Voice / Video / Screen Share State
  const [activeVoiceChannelId, setActiveVoiceChannelId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [videoOn, setVideoOn] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [screenQuality, setScreenQuality] = useState<'720p' | '1080p60'>('720p');
  const [localSpeakingLevel, setLocalSpeakingLevel] = useState(0);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});

  const wsRef = useRef<WebSocket | null>(null);
  const activeChannelIdRef = useRef<string | null>(null);
  const activeVoiceChannelIdRef = useRef<string | null>(null);
  const audioPipelineRef = useRef<ProcessedAudioPipeline | null>(null);
  const localVideoStreamRef = useRef<MediaStream | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const localVideoElRef = useRef<HTMLVideoElement | null>(null);
  const localScreenElRef = useRef<HTMLVideoElement | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const typingTimeoutRef = useRef<number | null>(null);
  const lastTypingSentRef = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const levelIntervalRef = useRef<number | null>(null);

  useEffect(() => {
    activeChannelIdRef.current = activeChannelId;
  }, [activeChannelId]);

  useEffect(() => {
    activeVoiceChannelIdRef.current = activeVoiceChannelId;
  }, [activeVoiceChannelId]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) || null,
    [channels, activeChannelId]
  );

  const loadWorkspace = useCallback(async () => {
    try {
      const [wsData, dirData] = await Promise.all([
        apiFetch<{
          channels: Channel[];
          onlineUserIds: string[];
          voiceParticipants: VoiceParticipant[];
        }>('/api/workspace'),
        apiFetch<{ members: MemberDirectoryItem[] }>('/api/users/directory'),
      ]);
      setChannels(wsData.channels);
      setOnlineUserIds(wsData.onlineUserIds);
      setVoiceParticipants(wsData.voiceParticipants);
      setMembers(dirData.members);
      setActiveChannelId((prev) => {
        if (prev && wsData.channels.some((c) => c.id === prev)) return prev;
        return wsData.channels[0]?.id || null;
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در بارگذاری فضای کار.');
    }
  }, []);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace, refreshSignal]);

  const loadMessages = useCallback(async (channelId: string, q = '') => {
    try {
      const url = `/api/channels/${encodeURIComponent(channelId)}/messages${
        q ? `?q=${encodeURIComponent(q)}` : ''
      }`;
      const res = await apiFetch<{ messages: ChatMessage[] }>(url);
      setMessages(res.messages);
    } catch (err) {
      setMessages([]);
      setErrorBanner(err instanceof Error ? err.message : 'خطا در دریافت پیام‌ها.');
    }
  }, []);

  useEffect(() => {
    if (activeChannel && activeChannel.type === 'text') {
      loadMessages(activeChannel.id, searchQuery);
    }
  }, [activeChannel, searchQuery, loadMessages]);

  useEffect(() => {
    if (activeChannel?.type === 'text' && !searchQuery) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, activeChannel?.type, searchQuery]);

  // ---------- WebRTC Helpers ----------
  const getCombinedOutgoingStream = useCallback((): MediaStream => {
    const out = new MediaStream();
    audioPipelineRef.current?.processedStream.getAudioTracks().forEach((t) => out.addTrack(t));
    if (localScreenStreamRef.current) {
      localScreenStreamRef.current.getVideoTracks().forEach((t) => out.addTrack(t));
    } else if (localVideoStreamRef.current) {
      localVideoStreamRef.current.getVideoTracks().forEach((t) => out.addTrack(t));
    }
    return out;
  }, []);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const createPeerConnection = useCallback(
    (peerUserId: string) => {
      const existing = peerConnectionsRef.current.get(peerUserId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(ICE_SERVERS);
      const localStream = getCombinedOutgoingStream();
      localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWs({ type: 'webrtc-ice', targetUserId: peerUserId, payload: event.candidate });
        }
      };

      pc.ontrack = (event) => {
        const stream = event.streams[0];
        if (stream) {
          setRemoteStreams((prev) => ({ ...prev, [peerUserId]: stream }));
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'closed' || pc.connectionState === 'failed') {
          peerConnectionsRef.current.delete(peerUserId);
          setRemoteStreams((prev) => {
            const copy = { ...prev };
            delete copy[peerUserId];
            return copy;
          });
        }
      };

      peerConnectionsRef.current.set(peerUserId, pc);
      return pc;
    },
    [getCombinedOutgoingStream, sendWs]
  );

  const renegotiatePeers = useCallback(async () => {
    const out = getCombinedOutgoingStream();
    for (const [peerId, pc] of peerConnectionsRef.current.entries()) {
      const senders = pc.getSenders();
      const audioTrack = out.getAudioTracks()[0] || null;
      const videoTrack = out.getVideoTracks()[0] || null;

      const audioSender = senders.find((s) => s.track?.kind === 'audio');
      if (audioSender) {
        await audioSender.replaceTrack(audioTrack).catch(() => {});
      } else if (audioTrack) {
        pc.addTrack(audioTrack, out);
      }

      const videoSender = senders.find((s) => s.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(videoTrack).catch(() => {});
      } else if (videoTrack) {
        pc.addTrack(videoTrack, out);
      }

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendWs({ type: 'webrtc-offer', targetUserId: peerId, payload: offer });
    }
  }, [getCombinedOutgoingStream, sendWs]);

  const leaveVoiceChannel = useCallback(() => {
    if (levelIntervalRef.current) {
      window.clearInterval(levelIntervalRef.current);
      levelIntervalRef.current = null;
    }
    audioPipelineRef.current?.stop();
    audioPipelineRef.current = null;
    localVideoStreamRef.current?.getTracks().forEach((t) => t.stop());
    localVideoStreamRef.current = null;
    localScreenStreamRef.current?.getTracks().forEach((t) => t.stop());
    localScreenStreamRef.current = null;
    peerConnectionsRef.current.forEach((pc) => pc.close());
    peerConnectionsRef.current.clear();
    setRemoteStreams({});
    setActiveVoiceChannelId(null);
    setVideoOn(false);
    setScreenSharing(false);
    setLocalSpeakingLevel(0);
    sendWs({ type: 'voice-leave' });
  }, [sendWs]);

  useEffect(() => {
    return () => {
      leaveVoiceChannel();
    };
  }, [leaveVoiceChannel]);

  // ---------- WebSocket Real-time Connection ----------
  useEffect(() => {
    const token = getAuthToken();
    if (!token) return;
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', token }));
    };

    ws.onmessage = async (event) => {
      let data: Record<string, any>;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }

      if (data.type === 'presence') {
        setOnlineUserIds(data.onlineUserIds || []);
        setVoiceParticipants(data.voiceParticipants || []);
      } else if (data.type === 'channel-created' && data.channel) {
        setChannels((prev) => (prev.some((c) => c.id === data.channel.id) ? prev : [...prev, data.channel]));
      } else if (data.type === 'channel-updated' && data.channel) {
        setChannels((prev) => prev.map((c) => (c.id === data.channel.id ? data.channel : c)));
      } else if (data.type === 'channel-deleted') {
        setChannels((prev) => prev.filter((c) => c.id !== data.channelId));
      } else if (data.type === 'message-created' && data.message) {
        if (data.message.channelId === activeChannelIdRef.current) {
          setMessages((prev) => (prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]));
        }
      } else if (data.type === 'message-updated' && data.message) {
        setMessages((prev) => prev.map((m) => (m.id === data.message.id ? data.message : m)));
      } else if (data.type === 'message-deleted') {
        setMessages((prev) => prev.filter((m) => m.id !== data.messageId));
      } else if (data.type === 'typing' && data.channelId === activeChannelIdRef.current) {
        setTypingLabel(`${data.displayName} در حال نوشتن است...`);
        if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = window.setTimeout(() => setTypingLabel(''), 2500);
      } else if (data.type === 'voice-kicked') {
        leaveVoiceChannel();
        setErrorBanner(data.reason || 'اتصال صوتی قطع شد.');
      } else if (data.type === 'voice-error') {
        setErrorBanner(data.error || 'خطا در اتصال صوتی.');
      } else if (data.type === 'member-updated' && data.user) {
        setMembers((prev) => {
          const exists = prev.some((m) => m.id === data.user.id);
          return exists ? prev.map((m) => (m.id === data.user.id ? { ...m, ...data.user } : m)) : prev;
        });
      } else if (data.type === 'webrtc-offer' && data.fromUserId && activeVoiceChannelIdRef.current) {
        const pc = createPeerConnection(data.fromUserId);
        await pc.setRemoteDescription(new RTCSessionDescription(data.payload));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendWs({ type: 'webrtc-answer', targetUserId: data.fromUserId, payload: answer });
      } else if (data.type === 'webrtc-answer' && data.fromUserId) {
        const pc = peerConnectionsRef.current.get(data.fromUserId);
        if (pc) await pc.setRemoteDescription(new RTCSessionDescription(data.payload));
      } else if (data.type === 'webrtc-ice' && data.fromUserId) {
        const pc = peerConnectionsRef.current.get(data.fromUserId);
        if (pc && data.payload) await pc.addIceCandidate(new RTCIceCandidate(data.payload)).catch(() => {});
      } else if (data.type === 'webrtc-peer-left' && data.userId) {
        const pc = peerConnectionsRef.current.get(data.userId);
        if (pc) {
          pc.close();
          peerConnectionsRef.current.delete(data.userId);
        }
        setRemoteStreams((prev) => {
          const copy = { ...prev };
          delete copy[data.userId];
          return copy;
        });
      }
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [createPeerConnection, leaveVoiceChannel, sendWs]);

  // Update live audio pipeline when user settings or mute changes
  useEffect(() => {
    audioPipelineRef.current?.updateSettings({
      noiseCancellation: user.preferences.noiseCancellation,
      inputVolume: user.preferences.inputVolume,
      micSensitivity: user.preferences.micSensitivity,
      muted: muted || deafened,
    });
    if (activeVoiceChannelId) {
      sendWs({ type: 'voice-state', muted, deafened, videoOn, screenSharing });
    }
  }, [
    muted,
    deafened,
    videoOn,
    screenSharing,
    user.preferences.noiseCancellation,
    user.preferences.inputVolume,
    user.preferences.micSensitivity,
    activeVoiceChannelId,
    sendWs,
  ]);

  // Push-to-talk Spacebar support when in voice channel
  useEffect(() => {
    if (!activeVoiceChannelId || !user.preferences.pushToTalk) return;
    const onDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        setMuted(false);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setMuted(true);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [activeVoiceChannelId, user.preferences.pushToTalk]);

  useEffect(() => {
    if (localVideoElRef.current) {
      localVideoElRef.current.srcObject = localVideoStreamRef.current;
    }
  }, [videoOn, activeChannelId, activeVoiceChannelId]);

  useEffect(() => {
    if (localScreenElRef.current) {
      localScreenElRef.current.srcObject = localScreenStreamRef.current;
    }
  }, [screenSharing, activeChannelId, activeVoiceChannelId]);

  async function joinVoiceChannel(channel: Channel) {
    setErrorBanner('');
    if (channel.isLocked && user.role !== 'admin') {
      setErrorBanner('این اتاق توسط مدیر بسته شده است.');
      return;
    }
    if (channel.premiumOnly && !isPremium) {
      setErrorBanner('ورود به این اتاق نیازمند اشتراک پرو است.');
      return;
    }
    if (activeVoiceChannelId === channel.id) {
      setActiveChannelId(channel.id);
      return;
    }

    leaveVoiceChannel();
    setActiveChannelId(channel.id);
    setActiveVoiceChannelId(channel.id);

    try {
      const pipeline = await createProcessedAudioPipeline({
        deviceId: user.preferences.inputDeviceId,
        noiseCancellation: user.preferences.noiseCancellation,
        echoCancellation: user.preferences.echoCancellation,
        autoGainControl: user.preferences.autoGainControl,
        inputVolume: user.preferences.inputVolume,
        micSensitivity: user.preferences.micSensitivity,
        muted: user.preferences.pushToTalk || muted,
      });
      audioPipelineRef.current = pipeline;
      if (user.preferences.pushToTalk) setMuted(true);

      levelIntervalRef.current = window.setInterval(() => {
        setLocalSpeakingLevel(pipeline.getLevel());
      }, 90);
    } catch {
      setErrorBanner('میکروفون در دسترس نیست؛ شما با حالت شنود وارد اتاق شدید.');
    }

    sendWs({ type: 'voice-join', channelId: channel.id, muted, deafened, videoOn: false, screenSharing: false });

    // Create offers to peers already inside this voice room
    const peers = voiceParticipants.filter((p) => p.channelId === channel.id && p.userId !== user.id);
    for (const peer of peers) {
      const pc = createPeerConnection(peer.userId);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendWs({ type: 'webrtc-offer', targetUserId: peer.userId, payload: offer });
    }
  }

  async function toggleCamera() {
    if (videoOn) {
      localVideoStreamRef.current?.getTracks().forEach((t) => t.stop());
      localVideoStreamRef.current = null;
      setVideoOn(false);
      await renegotiatePeers();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      localVideoStreamRef.current = stream;
      setVideoOn(true);
      await renegotiatePeers();
    } catch {
      setErrorBanner('دسترسی به دوربین امکان‌پذیر نیست.');
    }
  }

  async function toggleScreenShare() {
    if (screenSharing) {
      localScreenStreamRef.current?.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current = null;
      setScreenSharing(false);
      await renegotiatePeers();
      return;
    }
    if (screenQuality === '1080p60' && !isPremium) {
      setErrorBanner('شیر اسکرین ۱۰۸۰p / ۶۰fps ویژه اشتراک پرو است. کیفیت را روی ۷۲۰p بگذارید یا ارتقا دهید.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video:
          screenQuality === '1080p60'
            ? { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } }
            : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        audio: false,
      });
      stream.getVideoTracks()[0].onended = () => {
        localScreenStreamRef.current = null;
        setScreenSharing(false);
        renegotiatePeers().catch(() => {});
      };
      localScreenStreamRef.current = stream;
      setScreenSharing(true);
      await renegotiatePeers();
    } catch {
      setErrorBanner('اشتراک صفحه‌نمایش لغو شد یا مرورگر اجازه نداد.');
    }
  }

  async function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!activeChannel || !draft.trim()) return;
    setErrorBanner('');

    try {
      if (editingMsg) {
        const res = await apiFetch<{ message: ChatMessage }>(`/api/messages/${editingMsg.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ content: draft.trim() }),
        });
        setMessages((prev) => prev.map((m) => (m.id === res.message.id ? res.message : m)));
        setEditingMsg(null);
        setDraft('');
      } else {
        const res = await apiFetch<{ message: ChatMessage }>(`/api/channels/${activeChannel.id}/messages`, {
          method: 'POST',
          body: JSON.stringify({ content: draft.trim(), replyToId: replyTo?.id || null }),
        });
        setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
        setReplyTo(null);
        setDraft('');
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'ارسال پیام ناموفق بود.');
    }
  }

  async function handleReact(messageId: string, emoji: string) {
    setReactionPickerId(null);
    try {
      const res = await apiFetch<{ message: ChatMessage }>(`/api/messages/${messageId}/react`, {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      });
      setMessages((prev) => prev.map((m) => (m.id === res.message.id ? res.message : m)));
    } catch {}
  }

  async function handlePin(msg: ChatMessage) {
    try {
      const res = await apiFetch<{ message: ChatMessage }>(`/api/messages/${msg.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ pinned: !msg.pinned }),
      });
      setMessages((prev) => prev.map((m) => (m.id === res.message.id ? res.message : m)));
    } catch {}
  }

  async function handleDeleteMessage(msgId: string) {
    try {
      await apiFetch(`/api/messages/${msgId}`, { method: 'DELETE' });
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
    } catch {}
  }

  async function handleQuickToggleLock() {
    if (!activeChannel || user.role !== 'admin') return;
    try {
      const res = await apiFetch<{ channel: Channel }>(`/api/channels/${activeChannel.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isLocked: !activeChannel.isLocked }),
      });
      setChannels((prev) => prev.map((c) => (c.id === res.channel.id ? res.channel : c)));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تغییر قفل چنل ناموفق بود.');
    }
  }

  const textChannels = channels.filter((c) => c.type === 'text');
  const voiceChannels = channels.filter((c) => c.type === 'voice' || c.type === 'video');
  const displayedMessages = showPinnedOnly ? messages.filter((m) => m.pinned) : messages;
  const activeVoiceChannel = channels.find((c) => c.id === activeVoiceChannelId) || null;
  const roomParticipants = activeChannel
    ? voiceParticipants.filter((p) => p.channelId === activeChannel.id)
    : [];

  return (
    <div className="flex h-screen overflow-hidden bg-slate-100 text-slate-900 dark:bg-[#080f0c] dark:text-[#eef5f0]">
      {/* Server Rail */}
      <aside className="hidden w-16 shrink-0 flex-col items-center gap-3 border-l border-slate-200 bg-slate-200/70 py-3 sm:flex dark:border-white/[0.06] dark:bg-[#050a08]">
        <button
          type="button"
          onClick={() => setActiveChannelId(channels[0]?.id || null)}
          className="brand-bg flex h-11 w-11 items-center justify-center rounded-2xl text-white transition-transform hover:scale-105"
          title="سرور مرکزی پژواک"
        >
          <BrandMark size={26} />
        </button>

        <div className="h-px w-8 bg-slate-300 dark:bg-white/10" />

        <button
          type="button"
          onClick={() => {
            setSettingsTab('billing');
            setSettingsOpen(true);
          }}
          className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-emerald-700 transition-colors hover:bg-emerald-600 hover:text-white dark:bg-[#101c16] dark:text-emerald-300"
          title="اشتراک‌های پرو"
        >
          <Crown className="h-5 w-5" />
        </button>

        {user.role === 'admin' && (
          <button
            type="button"
            onClick={onOpenAdmin}
            className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-slate-700 transition-colors hover:bg-emerald-600 hover:text-white dark:bg-[#101c16] dark:text-slate-200"
            title="پنل ادمین"
          >
            <Shield className="h-5 w-5" />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenDeployGuide}
          className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-slate-600 transition-colors hover:bg-emerald-600 hover:text-white dark:bg-[#101c16] dark:text-slate-300"
          title="راهنمای نصب روی PaaS"
        >
          <Server className="h-5 w-5" />
        </button>

        <div className="mt-auto flex flex-col gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-slate-600 hover:text-emerald-500 dark:bg-[#101c16] dark:text-slate-300"
            title={isDark ? 'حالت روشن' : 'حالت تاریک'}
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </aside>

      {/* Channel Sidebar */}
      <aside
        className={`${
          mobileMenuOpen ? 'fixed inset-y-0 right-0 z-40 flex' : 'hidden'
        } w-64 shrink-0 flex-col border-l border-slate-200 bg-white md:flex dark:border-white/[0.06] dark:bg-[#0b130f]`}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4 dark:border-white/[0.06]">
          <h2 className="truncate text-sm font-extrabold">سرور مرکزی پژواک</h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowCreateChannel(true)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-emerald-500 dark:hover:bg-white/[0.06]"
              title="ساخت چنل جدید"
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="rounded-lg p-1.5 text-slate-500 md:hidden"
              aria-label="بستن منو"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4">
          {/* Text Channels */}
          <div>
            <div className="mb-1.5 flex items-center justify-between px-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
              <span>چنل‌های متنی</span>
              <button type="button" onClick={() => setShowCreateChannel(true)} className="hover:text-emerald-400">
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-0.5">
              {textChannels.map((ch) => {
                const selected = ch.id === activeChannelId;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => {
                      setActiveChannelId(ch.id);
                      setMobileMenuOpen(false);
                      setErrorBanner('');
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm transition-colors ${
                      selected
                        ? 'brand-soft brand-text font-semibold'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.04] dark:hover:text-slate-200'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {ch.isPrivate ? (
                        <Lock className="h-4 w-4 shrink-0" />
                      ) : (
                        <Hash className="h-4 w-4 shrink-0" />
                      )}
                      <span className="truncate">{ch.name}</span>
                    </span>
                    {ch.isLocked && (
                      <span className="shrink-0 text-[10px] font-medium text-rose-500">بسته</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Voice & Video Channels */}
          <div>
            <div className="mb-1.5 flex items-center justify-between px-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
              <span>صوتی، ویدئویی و شیر اسکرین</span>
            </div>
            <div className="space-y-1">
              {voiceChannels.map((ch) => {
                const selected = ch.id === activeChannelId;
                const participants = voiceParticipants.filter((p) => p.channelId === ch.id);
                return (
                  <div key={ch.id}>
                    <button
                      type="button"
                      onClick={() => {
                        joinVoiceChannel(ch);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm transition-colors ${
                        selected
                          ? 'brand-soft brand-text font-semibold'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.04] dark:hover:text-slate-200'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {ch.type === 'video' ? (
                          <Video className="h-4 w-4 shrink-0" />
                        ) : (
                          <Volume2 className="h-4 w-4 shrink-0" />
                        )}
                        <span className="truncate">{ch.name}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-[10px]">
                        {ch.premiumOnly && <Crown className="h-3 w-3 text-amber-400" />}
                        {ch.isLocked && <span className="text-rose-500">بسته</span>}
                      </span>
                    </button>

                    {participants.length > 0 && (
                      <div className="mr-6 mt-1 space-y-1">
                        {participants.map((p) => (
                          <div key={p.userId} className="flex items-center justify-between px-2 py-0.5 text-xs text-slate-500 dark:text-slate-400">
                            <span className="truncate">{p.displayName}</span>
                            <span className="flex items-center gap-1">
                              {p.screenSharing && <Monitor className="h-3 w-3 text-emerald-400" />}
                              {p.videoOn && <Video className="h-3 w-3 text-emerald-400" />}
                              {p.muted && <MicOff className="h-3 w-3 text-rose-400" />}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {user.role === 'admin' && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="flex w-full items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.07] px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/15 md:hidden dark:text-emerald-300"
            >
              <Shield className="h-4 w-4" />
              <span>ورود به پنل ادمین</span>
            </button>
          )}
        </div>

        {/* Active Voice Connection Strip */}
        {activeVoiceChannel && (
          <div className="border-t border-slate-200 bg-emerald-500/[0.08] px-3 py-2.5 dark:border-white/[0.06]">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  متصل به {activeVoiceChannel.name}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  نویز کنسلینگ: {user.preferences.noiseCancellation}
                </p>
              </div>
              <button
                type="button"
                onClick={leaveVoiceChannel}
                className="rounded-lg bg-rose-600/20 p-1.5 text-rose-500 hover:bg-rose-600/30"
                title="قطع تماس"
              >
                <PhoneOff className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* User Profile Bar */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-white/[0.06] dark:bg-[#070d0a]">
          <button
            type="button"
            onClick={() => {
              setSettingsTab('profile');
              setSettingsOpen(true);
            }}
            className="flex min-w-0 items-center gap-2 text-right"
          >
            <div className="brand-bg flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white">
              {user.displayName.slice(0, 1)}
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-bold">{user.displayName}</p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {user.role === 'admin' ? 'مدیر' : isPremium ? 'عضو پرو' : 'عضو پایه'}
              </p>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className={`rounded-lg p-1.5 transition-colors hover:bg-slate-200 dark:hover:bg-white/[0.07] ${
                muted ? 'text-rose-500' : 'text-slate-500 dark:text-slate-300'
              }`}
              title={muted ? 'وصل میکروفون' : 'قطع میکروفون'}
            >
              {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => setDeafened((d) => !d)}
              className={`rounded-lg p-1.5 transition-colors hover:bg-slate-200 dark:hover:bg-white/[0.07] ${
                deafened ? 'text-rose-500' : 'text-slate-500 dark:text-slate-300'
              }`}
              title="حالت سکوت هدفون"
            >
              <Headphones className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSettingsTab('voice');
                setSettingsOpen(true);
              }}
              className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-white/[0.07]"
              title="تنظیمات کاربری و نویز کنسلینگ"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Stage */}
      <main className="flex min-w-0 flex-1 flex-col bg-slate-50 dark:bg-[#0d1511]">
        {/* Header */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 dark:border-white/[0.06] dark:bg-[#0b130f]">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-1.5 text-slate-500 md:hidden"
              aria-label="باز کردن منو"
            >
              <Menu className="h-5 w-5" />
            </button>
            {activeChannel?.type === 'voice' ? (
              <Volume2 className="h-5 w-5 shrink-0 brand-text" />
            ) : activeChannel?.type === 'video' ? (
              <Video className="h-5 w-5 shrink-0 brand-text" />
            ) : activeChannel?.isPrivate ? (
              <Lock className="h-5 w-5 shrink-0 brand-text" />
            ) : (
              <Hash className="h-5 w-5 shrink-0 brand-text" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-bold">{activeChannel?.name || 'انتخاب چنل'}</h1>
                {activeChannel?.isLocked && (
                  <span className="shrink-0 text-xs font-medium text-rose-500">· بسته شده توسط مدیر</span>
                )}
              </div>
              {activeChannel?.topic && (
                <p className="hidden truncate text-xs text-slate-500 sm:block dark:text-slate-400">
                  {activeChannel.topic}
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {user.role === 'admin' && activeChannel && (
              <button
                type="button"
                onClick={handleQuickToggleLock}
                className="hidden items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 sm:inline-flex dark:border-white/15 dark:hover:bg-white/[0.06]"
              >
                {activeChannel.isLocked ? <LockOpen className="h-3.5 w-3.5 text-emerald-400" /> : <Lock className="h-3.5 w-3.5 text-rose-400" />}
                <span>{activeChannel.isLocked ? 'باز کردن' : 'بستن چنل'}</span>
              </button>
            )}

            {activeChannel?.type === 'text' && (
              <>
                <div className="relative hidden lg:block">
                  <Search className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="جست‌وجو..."
                    className="w-40 rounded-lg border border-slate-200 bg-slate-100 py-1.5 pl-3 pr-8 text-xs outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-black/30"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowPinnedOnly((p) => !p)}
                  className={`rounded-lg p-1.5 ${showPinnedOnly ? 'brand-soft brand-text' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.06]'}`}
                  title="پیام‌های پین‌شده"
                >
                  <Pin className="h-4 w-4" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setShowMembers((m) => !m)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
              title="نمایش اعضا"
            >
              <Users className="h-4 w-4" />
            </button>
          </div>
        </header>

        {errorBanner && (
          <div className="flex items-center justify-between border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-600 dark:text-rose-300">
            <span>{errorBanner}</span>
            <button type="button" onClick={() => setErrorBanner('')}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Voice / Video / Screen Share Stage */}
        {activeChannel && (activeChannel.type === 'voice' || activeChannel.type === 'video') ? (
          <div className="flex flex-1 flex-col overflow-hidden p-5">
            <div className="grid flex-1 gap-4 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {/* Local User Tile */}
              <div
                className={`relative flex min-h-[220px] flex-col items-center justify-center overflow-hidden rounded-2xl border bg-slate-900 text-white ${
                  localSpeakingLevel > user.preferences.micSensitivity * 0.5 && !muted
                    ? 'border-emerald-400 ring-2 ring-emerald-500/40'
                    : 'border-slate-700/70'
                }`}
              >
                {screenSharing ? (
                  <video
                    ref={localScreenElRef}
                    autoPlay
                    muted
                    playsInline
                    className="h-full w-full object-contain bg-black"
                  />
                ) : videoOn ? (
                  <video
                    ref={localVideoElRef}
                    autoPlay
                    muted
                    playsInline
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-3">
                    <div className="brand-bg flex h-20 w-20 items-center justify-center rounded-full text-2xl font-bold">
                      {user.displayName.slice(0, 1)}
                    </div>
                    <p className="text-sm font-semibold">{user.displayName} (شما)</p>
                    <p className="text-xs text-emerald-300/80">
                      نویز کنسلینگ: {user.preferences.noiseCancellation}
                    </p>
                  </div>
                )}
                <div className="absolute bottom-3 right-3 flex items-center gap-2 rounded-lg bg-black/65 px-2.5 py-1 text-xs">
                  {muted ? <MicOff className="h-3.5 w-3.5 text-rose-400" /> : <Mic className="h-3.5 w-3.5 text-emerald-400" />}
                  <span>{screenSharing ? 'در حال اشتراک صفحه' : videoOn ? 'دوربین فعال' : 'اتاق صوتی'}</span>
                </div>
              </div>

              {/* Remote Participants */}
              {roomParticipants
                .filter((p) => p.userId !== user.id)
                .map((p) => {
                  const stream = remoteStreams[p.userId];
                  return (
                    <RemoteMediaTile key={p.userId} participant={p} stream={stream} deafened={deafened} />
                  );
                })}

              {roomParticipants.filter((p) => p.userId !== user.id).length === 0 && (
                <div className="flex min-h-[220px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-white/15 dark:text-slate-400">
                  <Volume2 className="mb-2 h-8 w-8 opacity-60" />
                  <p className="font-medium">در انتظار پیوستن سایر اعضا به {activeChannel.name}</p>
                  <p className="mt-1 text-xs">می‌توانید دوربین یا شیر اسکرین خود را همین حالا آزمایش کنید.</p>
                </div>
              )}
            </div>

            {/* Call Control Dock */}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3 dark:border-white/[0.08] dark:bg-[#0b130f]">
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-colors ${
                  muted ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-800 hover:bg-slate-200 dark:bg-white/[0.08] dark:text-white'
                }`}
              >
                {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                <span>{muted ? 'وصل صدا' : 'بی‌صدا'}</span>
              </button>

              <button
                type="button"
                onClick={toggleCamera}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-colors ${
                  videoOn ? 'brand-bg text-white' : 'bg-slate-100 text-slate-800 hover:bg-slate-200 dark:bg-white/[0.08] dark:text-white'
                }`}
              >
                {videoOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
                <span>{videoOn ? 'قطع دوربین' : 'ویدئوکال'}</span>
              </button>

              <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-white/[0.06]">
                <select
                  value={screenQuality}
                  onChange={(e) => setScreenQuality(e.target.value as '720p' | '1080p60')}
                  className="bg-transparent px-2 py-1.5 text-xs outline-none dark:text-white"
                  aria-label="کیفیت شیر اسکرین"
                >
                  <option value="720p" className="text-slate-900">720p / 30fps</option>
                  <option value="1080p60" className="text-slate-900">1080p / 60fps (پرو)</option>
                </select>
                <button
                  type="button"
                  onClick={toggleScreenShare}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    screenSharing ? 'brand-bg text-white' : 'hover:bg-white dark:hover:bg-white/10'
                  }`}
                >
                  {screenSharing ? <MonitorOff className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
                  <span>{screenSharing ? 'توقف اشتراک' : 'شیر اسکرین'}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSettingsTab('voice');
                  setSettingsOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-200 dark:bg-white/[0.08] dark:text-white"
              >
                <Settings className="h-4 w-4" />
                <span>نویز کنسلینگ</span>
              </button>

              <button
                type="button"
                onClick={leaveVoiceChannel}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-rose-500"
              >
                <PhoneOff className="h-4 w-4" />
                <span>خروج از تماس</span>
              </button>
            </div>
          </div>
        ) : (
          /* Text Channel View */
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-1">
              {displayedMessages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center text-slate-500 dark:text-slate-400">
                  <Hash className="mb-2 h-9 w-9 opacity-50" />
                  <p className="text-sm font-semibold">
                    {showPinnedOnly ? 'پیام پین‌شده‌ای وجود ندارد.' : `شروع گفت‌وگو در #${activeChannel?.name || ''}`}
                  </p>
                </div>
              ) : (
                displayedMessages.map((msg) => (
                  <article
                    key={msg.id}
                    className={`group relative rounded-xl px-3 transition-colors hover:bg-slate-200/50 dark:hover:bg-white/[0.03] ${
                      user.preferences.density === 'compact' ? 'py-1' : 'py-2.5'
                    }`}
                  >
                    {msg.replyToSnippet && (
                      <div className="mb-1 mr-10 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <Reply className="h-3 w-3" />
                        <span className="font-semibold">{msg.replyToAuthor}:</span>
                        <span className="truncate">{msg.replyToSnippet}</span>
                      </div>
                    )}

                    <div className="flex items-start gap-3">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
                          msg.authorRole === 'admin' ? 'bg-emerald-600' : 'bg-slate-700'
                        }`}
                      >
                        {msg.authorName.slice(0, 1)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-bold text-slate-900 dark:text-white">{msg.authorName}</span>
                          {msg.authorRole === 'admin' && (
                            <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">مدیر</span>
                          )}
                          {msg.authorPremium && msg.authorRole !== 'admin' && (
                            <span className="text-[11px] font-medium text-amber-500">پرو</span>
                          )}
                          <span className="tabular-nums text-[11px] text-slate-400">
                            {formatTimeShort(msg.createdAt)}
                          </span>
                          {msg.editedAt && <span className="text-[10px] text-slate-400">(ویرایش‌شده)</span>}
                          {msg.pinned && <span className="text-[10px] font-medium text-amber-500">پین‌شده</span>}
                        </div>
                        <div className="mt-1 text-sm leading-7 text-slate-800 dark:text-slate-200">
                          {renderSafeMessageContent(msg.content)}
                        </div>

                        {msg.reactions.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {msg.reactions.map((r) => (
                              <button
                                key={r.emoji}
                                type="button"
                                onClick={() => handleReact(msg.id, r.emoji)}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs ${
                                  r.userIds.includes(user.id)
                                    ? 'border-emerald-500/50 bg-emerald-500/15'
                                    : 'border-slate-200 bg-white dark:border-white/10 dark:bg-white/[0.04]'
                                }`}
                              >
                                <span>{r.emoji}</span>
                                <span className="tabular-nums text-[11px]">{r.userIds.length}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Hover Actions */}
                    <div className="absolute left-3 top-2 hidden items-center gap-0.5 rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm group-hover:flex dark:border-white/10 dark:bg-[#101c16]">
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setReactionPickerId((prev) => (prev === msg.id ? null : msg.id))}
                          className="rounded p-1 text-slate-500 hover:text-emerald-400"
                          title="واکنش"
                        >
                          <SmilePlus className="h-3.5 w-3.5" />
                        </button>
                        {reactionPickerId === msg.id && (
                          <div className="absolute left-0 top-7 z-20 flex gap-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg dark:border-white/10 dark:bg-[#0b130f]">
                            {QUICK_REACTIONS.map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => handleReact(msg.id, emoji)}
                                className="rounded p-1 hover:bg-slate-100 dark:hover:bg-white/10"
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTo(msg);
                          setEditingMsg(null);
                        }}
                        className="rounded p-1 text-slate-500 hover:text-emerald-400"
                        title="پاسخ"
                      >
                        <Reply className="h-3.5 w-3.5" />
                      </button>
                      {user.role === 'admin' && (
                        <button
                          type="button"
                          onClick={() => handlePin(msg)}
                          className="rounded p-1 text-slate-500 hover:text-amber-400"
                          title="پین کردن"
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {(msg.authorId === user.id || user.role === 'admin') && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMsg(msg);
                              setDraft(msg.content);
                              setReplyTo(null);
                            }}
                            className="rounded p-1 text-slate-500 hover:text-emerald-400"
                            title="ویرایش"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMessage(msg.id)}
                            className="rounded p-1 text-slate-500 hover:text-rose-400"
                            title="حذف"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                ))
              )}
              <div ref={messagesEndRef} />
            </div>

            {typingLabel && (
              <div className="px-6 pb-1 text-xs text-emerald-600 dark:text-emerald-400">{typingLabel}</div>
            )}

            {/* Composer */}
            <div className="border-t border-slate-200 bg-white px-4 py-3 dark:border-white/[0.06] dark:bg-[#0b130f]">
              {activeChannel?.isLocked && user.role !== 'admin' ? (
                <div className="flex items-center justify-center gap-2 rounded-xl bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-600 dark:text-rose-300">
                  <Lock className="h-4 w-4" />
                  <span>این چنل توسط مدیر بسته شده است و امکان ارسال پیام جدید وجود ندارد.</span>
                </div>
              ) : (
                <form onSubmit={handleSendMessage} className="space-y-2">
                  {(replyTo || editingMsg) && (
                    <div className="flex items-center justify-between rounded-lg bg-slate-100 px-3 py-1.5 text-xs dark:bg-white/[0.05]">
                      <span>
                        {editingMsg
                          ? 'در حال ویرایش پیام'
                          : `در پاسخ به ${replyTo?.authorName}: ${replyTo?.content.slice(0, 60)}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTo(null);
                          setEditingMsg(null);
                          setDraft('');
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={draft}
                      maxLength={2000}
                      onChange={(e) => {
                        setDraft(e.target.value);
                        if (activeChannel && Date.now() - lastTypingSentRef.current > 2000) {
                          lastTypingSentRef.current = Date.now();
                          sendWs({ type: 'typing', channelId: activeChannel.id });
                        }
                      }}
                      placeholder={`پیام در #${activeChannel?.name || ''}... (برای کد از \`کد\` استفاده کنید)`}
                      className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm outline-none transition-colors focus:border-emerald-500 dark:border-white/10 dark:bg-black/30"
                    />
                    <button
                      type="submit"
                      disabled={!draft.trim()}
                      className="brand-bg inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white transition-colors disabled:opacity-40"
                      aria-label="ارسال پیام"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Members Sidebar */}
      {showMembers && (
        <aside className="hidden w-56 shrink-0 flex-col border-r border-slate-200 bg-white px-3 py-4 xl:flex dark:border-white/[0.06] dark:bg-[#0b130f]">
          <p className="mb-3 px-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            اعضا ({members.length.toLocaleString('fa-IR')})
          </p>
          <div className="flex-1 space-y-1.5 overflow-y-auto">
            {members.map((m) => {
              const online = onlineUserIds.includes(m.id);
              return (
                <div
                  key={m.id}
                  className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 ${online ? '' : 'opacity-60'}`}
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-700 text-xs font-bold text-white">
                    {m.displayName.slice(0, 1)}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold">{m.displayName}</p>
                    <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                      {m.role === 'admin' ? 'مدیر' : m.premium ? 'پرو' : online ? 'آنلاین' : 'آفلاین'}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>
      )}

      {/* Modals */}
      <ChannelModal
        isOpen={showCreateChannel}
        isAdmin={user.role === 'admin'}
        members={members.filter((m) => m.id !== user.id)}
        onClose={() => setShowCreateChannel(false)}
        onCreated={(ch) => {
          setChannels((prev) => (prev.some((c) => c.id === ch.id) ? prev : [...prev, ch]));
          setActiveChannelId(ch.id);
        }}
      />

      <SettingsModal
        isOpen={settingsOpen}
        user={user}
        isPremium={isPremium}
        plans={plans}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
        onUserUpdated={onUserUpdated}
        onOpenCheckout={onOpenCheckout}
        onLogout={onLogout}
      />
    </div>
  );
}

function RemoteMediaTile({
  participant,
  stream,
  deafened,
}: {
  participant: VoiceParticipant;
  stream?: MediaStream;
  deafened: boolean;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current && stream) {
      ref.current.srcObject = stream;
    }
  }, [stream]);

  const hasVideo = Boolean(stream && stream.getVideoTracks().length > 0 && (participant.videoOn || participant.screenSharing));

  return (
    <div className="relative flex min-h-[220px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-slate-700/70 bg-slate-900 text-white">
      {stream ? (
        <video
          ref={ref}
          autoPlay
          playsInline
          muted={deafened}
          className={hasVideo ? 'h-full w-full object-cover' : 'hidden'}
        />
      ) : null}
      {!hasVideo && (
        <div className="flex flex-col items-center gap-3">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-emerald-700/60 text-2xl font-bold">
            {participant.displayName.slice(0, 1)}
          </div>
          <p className="text-sm font-semibold">{participant.displayName}</p>
        </div>
      )}
      <div className="absolute bottom-3 right-3 flex items-center gap-2 rounded-lg bg-black/65 px-2.5 py-1 text-xs">
        {participant.muted ? <MicOff className="h-3.5 w-3.5 text-rose-400" /> : <Mic className="h-3.5 w-3.5 text-emerald-400" />}
        <span>{participant.displayName}</span>
      </div>
    </div>
  );
}
