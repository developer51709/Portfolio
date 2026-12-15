/**
 * WebRTC helpers shared by the studio page and the server-side broadcast page.
 *
 * The studio only sends its capture to the broadcast page on the VM. That page
 * owns the Twitch WHIP connection, so these helpers cover both links: waiting
 * for a complete offer, preferring H.264 for Twitch, and capping a large
 * capture at 1080p.
 */

/** Wait for a complete SDP, or send what we have after the timeout. */
export const waitForIce = (
  pc: RTCPeerConnection,
  timeoutMs: number,
): Promise<void> =>
  new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    const finish = (): void => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    };
    const onChange = (): void => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });

/** Twitch's WHIP ingest wants H.264 video; keep it first when offered. */
export const preferH264 = (pc: RTCPeerConnection): void => {
  const reader = (
    RTCRtpSender as unknown as {
      getCapabilities?: (kind: string) => RTCRtpCapabilities | null;
    }
  ).getCapabilities;
  const capabilities = reader?.('video');
  if (!capabilities) return;
  const h264 = capabilities.codecs.filter((codec) =>
    /h264/i.test(codec.mimeType),
  );
  if (h264.length === 0) return;
  const rest = capabilities.codecs.filter(
    (codec) => !/h264/i.test(codec.mimeType),
  );
  for (const transceiver of pc.getTransceivers()) {
    try {
      transceiver.setCodecPreferences([...h264, ...rest]);
    } catch {
      // A browser that refuses the order still negotiates its own codecs.
    }
  }
};

/**
 * Resolve once media reaches the other side, or reject if ICE or DTLS fails.
 * A WHIP answer only means Twitch took the offer; the channel goes live after
 * the media connection is up, so callers must wait for that before saying
 * "live".
 */
export const waitForConnection = (
  pc: RTCPeerConnection,
  timeoutMs: number,
  failedMessage = 'The media connection failed.',
  timeoutMessage = 'The media connection did not come up in time.',
): Promise<void> =>
  new Promise((resolve, reject) => {
    if (pc.connectionState === 'connected') {
      resolve();
      return;
    }
    const cleanup = (): void => {
      clearTimeout(timer);
      pc.removeEventListener('connectionstatechange', onChange);
    };
    const onChange = (): void => {
      if (pc.connectionState === 'connected') {
        cleanup();
        resolve();
      } else if (pc.connectionState === 'failed') {
        cleanup();
        reject(new Error(failedMessage));
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    pc.addEventListener('connectionstatechange', onChange);
  });

/**
 * Cap a video sender at 1080p and 6 Mbps. A larger source is scaled down to
 * fit so the ingest does not refuse the stream.
 */
export const limitVideo = async (
  sender: RTCRtpSender,
  track: MediaStreamTrack,
): Promise<void> => {
  try {
    const settings = track.getSettings();
    const width = settings.width ?? 1920;
    const height = settings.height ?? 1080;
    const scale = Math.max(1, width / 1920, height / 1080);
    const parameters = sender.getParameters();
    const encodings =
      parameters.encodings.length > 0 ? parameters.encodings : [{}];
    parameters.encodings = encodings.map((encoding) => ({
      ...encoding,
      scaleResolutionDownBy: scale > 1 ? scale : encoding.scaleResolutionDownBy,
      maxBitrate: 6_000_000,
      maxFramerate: 60,
    }));
    await sender.setParameters(parameters);
  } catch {
    // Some browsers refuse a cap this early; the default still works.
  }
};
