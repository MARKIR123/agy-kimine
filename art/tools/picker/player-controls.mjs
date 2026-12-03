const textInput = 'textarea, input:is(:not([type]), [type=text], [type=number], [type=search], [type=email], [type=tel], [type=url], [type=password])';

export function frameKeyDelta(event) {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
      event.target?.isContentEditable || event.target?.closest?.(textInput)) return 0;
  const key = event.key?.toLowerCase();
  const amount = event.shiftKey ? 10 : 1;
  if (key === 'a' || event.code === 'Comma') return -amount;
  if (key === 'd' || event.code === 'Period') return amount;
  return 0;
}

export function seekRequestedFrame(video, frame, fps) {
  // Let decoding finish so held shortcuts cannot keep restarting the current seek.
  if (video.seeking) return;
  // Seek inside the requested frame, away from rounded media timestamps.
  const seconds = Math.max(0, Math.min((frame + 0.5) / fps, video.duration - 0.000001));
  if (Math.abs(video.currentTime - seconds) > 0.000001) video.currentTime = seconds;
}
