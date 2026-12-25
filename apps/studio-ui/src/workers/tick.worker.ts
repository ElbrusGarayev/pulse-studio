// Only wakes the look-ahead scheduler; musical timing comes from the audio clock.
let timer: ReturnType<typeof setInterval> | undefined;
onmessage = (e: MessageEvent<'start' | 'stop'>) => {
  clearInterval(timer);
  if (e.data === 'start') timer = setInterval(() => postMessage(0), 25);
};
