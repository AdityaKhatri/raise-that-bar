// The colour class of a workout or session group (styles in styles/global.css).

const GROUP_CLASS: Record<string, string> = {
  warmup: 'g-warmup',
  mobility: 'g-mobility',
  activation: 'g-activation',
  main: 'g-main',
  accessory: 'g-accessory',
  cardio: 'g-cardio',
  cooldown: 'g-cooldown',
};

export function groupClass(groupType: string): string {
  return GROUP_CLASS[groupType] ?? 'g-main';
}
