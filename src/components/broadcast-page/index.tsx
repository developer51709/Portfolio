/**
 * The server-side broadcast page.
 *
 * A headless browser on the VM loads this page when the studio goes live. It
 * receives the studio's screen or camera over WebRTC, draws the same
 * 1920 x 1080 stage the studio used to draw (capture, covers, alert box, goal
 * bar, subathon clock and chat corner), and publishes that picture to Twitch.
 *
 * The studio can reload, close or sit in another tab: this page holds the
 * Twitch connection and keeps drawing the covers and overlays, on a dark frame
 * when no capture is attached, until a studio links a capture again. The page
 * also never hides, so the animations keep their full frame rate.
 *
 * Only the local broadcast browser uses it: every call carries the one-time
 * token from the URL in the Authorization header.
 */
import { useEffect, useRef } from 'react';
import {
  createStage,
  type Stage,
  type StageChatMessage,
  type StageOverlays,
  type StageState,
  type StageTwitch,
} from '../../utils/stream-stage';
import {
  limitVideo,
  preferH264,
  waitForConnection,
  waitForIce,
} from '../../utils/stream-rtc';

interface StreamState {
  scene?: string;
  overlays?: Partial<StageOverlays>;
}

interface SignalMessage {
  seq: number;
  data?: { offer?: string; answer?: string };
}

interface SourceLink {
  pc: RTCPeerConnection;
  video: MediaStreamTrack | null;
  audio: MediaStreamTrack | null;
}

const STATE_POLL_MS = 1_500;
const SIGNAL_POLL_MS = 200;
const ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
const SCENES = ['starting', 'live', 'brb'] as const;
type Scene = (typeof SCENES)[number];

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong';

const BroadcastPage = () => {
  const token =
    typeof window === 'undefined'
      ? ''
      : (new URLSearchParams(window.location.search).get('token') ?? '');
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!token || !video) return;

    let disposed = false;
    const timers: number[] = [];
    const auth = { authorization: `Bearer ${token}` };

    const report = (body: Record<string, unknown>): void => {
      void fetch('/api/stream/broadcast/report', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', ...auth },
        body: JSON.stringify(body),
      }).catch(() => undefined);
    };

    const fail = (message: string): void => {
      if (disposed) return;
      report({ error: message });
    };

    const postSignal = async (data: unknown): Promise<void> => {
      const response = await fetch('/api/stream/broadcast/signal', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', ...auth },
        body: JSON.stringify({ data }),
      });
      if (!response.ok) {
        throw new Error(`The studio signal was refused (${response.status})`);
      }
    };

    /** The signal to Twitch: the stage canvas plus the studio's microphone. */
    const twitchState: StageState = {
      scene: 'live',
      overlays: { alerts: true, goal: true, subathon: true, chat: true },
      twitch: null,
      chat: [],
    };
    let sourceLive = false;
    let stage: Stage;
    try {
      stage = createStage({
        video,
        hasVideo: () => sourceLive,
        state: twitchState,
      });
    } catch (error) {
      fail(errorText(error));
      return undefined;
    }

    let source: SourceLink | null = null;
    let twitch: RTCPeerConnection | null = null;
    let audioSender: RTCRtpSender | null = null;
    let silentTrack: MediaStreamTrack | null = null;
    let silentStream: MediaStream | null = null;
    let silentCtx: AudioContext | null = null;
    let silentOsc: OscillatorNode | null = null;
    let remoteAudio: MediaStreamTrack | null = null;

    /** Send the studio's microphone, or silence when a capture has none. */
    const sendAudio = async (track: MediaStreamTrack | null): Promise<void> => {
      remoteAudio = track;
      if (!audioSender) return;
      const target = track ?? silentTrack;
      if (!target) return;
      await audioSender.replaceTrack(target).catch(() => undefined);
    };

    const makeSilent = (): MediaStreamTrack | null => {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtor) return null;
      try {
        const ctx = new AudioCtor();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        gain.gain.value = 0;
        const destination = ctx.createMediaStreamDestination();
        osc.connect(gain);
        gain.connect(destination);
        osc.start();
        silentCtx = ctx;
        silentOsc = osc;
        silentStream = destination.stream;
        return destination.stream.getAudioTracks()[0] ?? null;
      } catch {
        return null;
      }
    };

    /** Drop the studio link: black picture, silent audio, overlays stay. */
    const dropSource = (): void => {
      const current = source;
      source = null;
      sourceLive = false;
      if (current) {
        current.pc.onconnectionstatechange = null;
        current.pc.oniceconnectionstatechange = null;
        try {
          current.pc.close();
        } catch {
          // The connection is already closed.
        }
      }
      if (video.srcObject) video.srcObject = null;
      void sendAudio(null);
    };

    const attachVideoTrack = (
      pc: RTCPeerConnection,
      track: MediaStreamTrack,
    ) => {
      const mount = (): void => {
        if (source?.pc !== pc || disposed) return;
        video.srcObject = new MediaStream([track]);
        video.onloadedmetadata = () => {
          if (
            source?.pc === pc &&
            track.readyState === 'live' &&
            !track.muted
          ) {
            sourceLive = true;
          }
        };
        void video.play().catch(() => undefined);
      };
      track.onmute = () => {
        if (source?.pc !== pc) return;
        sourceLive = false;
        video.srcObject = null;
        report({ source: false });
      };
      track.onunmute = () => {
        if (source?.pc !== pc) return;
        mount();
        report({ source: true });
      };
      track.onended = () => {
        if (source?.pc !== pc) return;
        sourceLive = false;
        video.srcObject = null;
        report({ source: false });
      };
      mount();
      report({ source: true });
    };

    const acceptOffer = async (sdp: string): Promise<void> => {
      dropSource();
      await sendAudio(null);
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const link: SourceLink = { pc, video: null, audio: null };
      source = link;

      pc.onconnectionstatechange = () => {
        if (source !== link) return;
        if (
          pc.connectionState === 'failed' ||
          pc.connectionState === 'closed'
        ) {
          dropSource();
        }
      };
      pc.oniceconnectionstatechange = () => {
        if (source !== link) return;
        if (pc.iceConnectionState === 'disconnected') {
          timers.push(
            window.setTimeout(() => {
              if (source === link && pc.iceConnectionState === 'disconnected') {
                dropSource();
              }
            }, 4_000),
          );
        }
      };
      pc.ontrack = (event) => {
        if (source !== link || disposed) return;
        const track = event.track;
        if (track.kind === 'video') {
          link.video = track;
          attachVideoTrack(pc, track);
          return;
        }
        link.audio = track;
        void sendAudio(track);
        track.onmute = () => {
          if (source === link) void sendAudio(null);
        };
        track.onunmute = () => {
          if (source === link) void sendAudio(track);
        };
        track.onended = () => {
          if (source === link) void sendAudio(null);
        };
      };

      try {
        await pc.setRemoteDescription({ type: 'offer', sdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await waitForIce(pc, 3_000);
        if (disposed || source !== link) return;
        await postSignal({
          answer: pc.localDescription?.sdp ?? answer.sdp ?? '',
        });
      } catch (error) {
        if (source === link) dropSource();
        fail(`Could not link the studio capture: ${errorText(error)}`);
      }
    };

    /** Send the stage and the microphone to Twitch over WHIP. */
    const publish = async (): Promise<void> => {
      const picture = stage.stream.getVideoTracks()[0];
      if (!picture) throw new Error('The broadcast picture did not start');
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      twitch = pc;
      const videoSender = pc.addTrack(picture, stage.stream);
      await limitVideo(videoSender, picture);
      silentTrack = makeSilent();
      const audio = remoteAudio ?? silentTrack;
      if (audio) {
        audioSender = pc.addTrack(
          audio,
          silentStream ?? new MediaStream([audio]),
        );
      }
      preferH264(pc);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIce(pc, 5_000);
      const sdp = pc.localDescription?.sdp ?? offer.sdp ?? '';
      const response = await fetch('/api/stream/whip', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'content-type': 'application/sdp', ...auth },
        body: sdp,
      });
      const answer = await response.text();
      if (!response.ok) {
        let reason = `Twitch refused the stream (HTTP ${response.status})`;
        try {
          const parsed = JSON.parse(answer) as { error?: string };
          if (parsed.error) reason = parsed.error;
        } catch {
          // A plain text body still carries the status.
        }
        throw new Error(reason);
      }
      if (disposed) return;
      await pc.setRemoteDescription({ type: 'answer', sdp: answer });
      await waitForConnection(
        pc,
        20_000,
        'Twitch did not accept the media connection. Check your network and the stream key.',
        'Twitch did not answer the media connection in time.',
      );
      if (disposed) return;
      report({ publishing: true });
      pc.addEventListener('connectionstatechange', () => {
        if (disposed || twitch !== pc) return;
        if (pc.connectionState === 'failed') {
          fail('The connection to Twitch dropped. The stream is stopped.');
        }
      });
    };

    /** Follow the scene, overlay switches, alert/goal/subathon and chat. */
    let chatCursor = 0;
    let chatChannel = '';
    const refreshState = async (): Promise<void> => {
      try {
        const [streamRes, twitchRes, chatRes] = await Promise.all([
          fetch('/api/stream/state', { cache: 'no-store' }),
          fetch('/api/twitch/state', { cache: 'no-store' }),
          fetch(`/api/twitch/chat?after=${chatCursor}`, { cache: 'no-store' }),
        ]);
        if (disposed) return;
        if (streamRes.ok) {
          const data = (await streamRes.json()) as StreamState;
          if (SCENES.includes(data.scene as Scene)) {
            twitchState.scene = data.scene as Scene;
          }
          twitchState.overlays = {
            alerts: data.overlays?.alerts !== false,
            goal: data.overlays?.goal !== false,
            subathon: data.overlays?.subathon !== false,
            chat: data.overlays?.chat !== false,
          };
        }
        if (twitchRes.ok) {
          twitchState.twitch = (await twitchRes.json()) as StageTwitch;
        }
        if (chatRes.ok) {
          const data = (await chatRes.json()) as {
            channel?: string;
            messages?: StageChatMessage[];
          };
          if (data.channel && data.channel !== chatChannel) {
            chatChannel = data.channel;
            chatCursor = 0;
            twitchState.chat = [];
          }
          const fresh = data.messages ?? [];
          if (fresh.length > 0) {
            chatCursor = Math.max(
              chatCursor,
              ...fresh.map((message) => message.seq),
            );
            twitchState.chat = [...twitchState.chat, ...fresh].slice(-12);
          }
        }
        stage.setState({
          ...twitchState,
          overlays: { ...twitchState.overlays },
          chat: [...twitchState.chat],
        });
      } catch {
        // Keep the last snapshot; the next poll tries again.
      }
    };

    let cursor = 0;
    let signalling = false;
    const pollSignal = async (): Promise<void> => {
      if (signalling || disposed) return;
      signalling = true;
      try {
        const response = await fetch(
          `/api/stream/broadcast/signal?for=page&after=${cursor}`,
          { cache: 'no-store', headers: auth },
        );
        if (!response.ok) return;
        const data = (await response.json()) as {
          seq?: number;
          messages?: SignalMessage[];
        };
        if (typeof data.seq === 'number' && data.seq >= cursor) {
          cursor = data.seq;
        }
        for (const message of data.messages ?? []) {
          if (typeof message.data?.offer === 'string') {
            void acceptOffer(message.data.offer);
          }
        }
      } catch {
        // The next poll tries again.
      } finally {
        signalling = false;
      }
    };

    void publish().catch((error) => fail(errorText(error)));
    void refreshState();
    timers.push(window.setInterval(() => void refreshState(), STATE_POLL_MS));
    timers.push(window.setInterval(() => void pollSignal(), SIGNAL_POLL_MS));

    return () => {
      disposed = true;
      timers.forEach((timer) => window.clearTimeout(timer));
      dropSource();
      stage.stop();
      if (twitch) {
        const pc = twitch;
        twitch = null;
        try {
          pc.close();
        } catch {
          // The connection is already closed.
        }
        void fetch('/api/stream/whip', {
          method: 'DELETE',
          cache: 'no-store',
          headers: auth,
          keepalive: true,
        }).catch(() => undefined);
      }
      if (silentOsc) {
        try {
          silentOsc.stop();
        } catch {
          // The oscillator is already stopped.
        }
      }
      if (silentCtx) void silentCtx.close().catch(() => undefined);
    };
  }, [token]);

  return (
    <div className="fixed inset-0 bg-black">
      <video
        ref={videoRef}
        muted
        playsInline
        autoPlay
        className="pointer-events-none fixed left-0 top-0 h-px w-px opacity-0"
      />
    </div>
  );
};

export default BroadcastPage;
