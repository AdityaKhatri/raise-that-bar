import type { HelpTopicId } from '../ids';
import meals from './meals.md?raw';
import mealGood from './images/meal-good.jpg';
import mealVague from './images/meal-vague.jpg';

export interface HelpTopic {
  title: string;
  markdown: string;
  /** File names used in the Markdown → bundled URLs (cached with the app's assets). */
  assets: Record<string, string>;
}

// To add a topic: write <id>.md here, import its images or videos below, add the
// id to HelpTopicId. Media: ![alt](file-or-url "caption") on its own line.
export const HELP_TOPICS: Record<HelpTopicId, HelpTopic> = {
  meals: {
    title: 'How to add a meal',
    markdown: meals,
    assets: { 'meal-good.jpg': mealGood, 'meal-vague.jpg': mealVague },
  },
};
