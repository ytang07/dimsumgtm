// Browser-safe: the templates read these too.
export const MOTION_SPEEDS = ["slow", "normal", "fast"] as const;
export const MOTION_ENTRANCES = ["fade", "rise", "none"] as const;
export const MOTION_TRANSITIONS = ["fade", "slide", "none"] as const;
// How the animation moves. emphasis = key numbers pop in with a scale; off means nothing zooms.
export interface Motion { speed: (typeof MOTION_SPEEDS)[number]; entrance: (typeof MOTION_ENTRANCES)[number]; transition: (typeof MOTION_TRANSITIONS)[number]; emphasis: boolean }
export const DEFAULT_MOTION: Motion = { speed: "normal", entrance: "rise", transition: "fade", emphasis: true };

// Yujian's ElevenLabs voice clone and the model that renders it best (eleven_v4: cloning accuracy).
export interface VoiceSettings { voiceId: string; modelId: string; enabled: boolean }
export const DEFAULT_VOICE: VoiceSettings = { voiceId: "il3tHwOeoPdzf23z9Qxl", modelId: "eleven_v4", enabled: true };
