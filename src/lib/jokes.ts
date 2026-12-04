import type { NewsItem } from './news';

/** Kid-friendly jokes for days Gemini isn't set up or doesn't answer. One a day, in turn. */
export const BUILT_IN_JOKES = [
  'Why did the piggy bank go to school? It wanted to be a little more cent-sible.',
  'Why don’t eggs tell jokes? They’d crack each other up.',
  'What do you call a sleeping dinosaur? A dino-snore.',
  'Why did the math book look sad? It had too many problems.',
  'What do you call a bear with no teeth? A gummy bear.',
  'Why did the cookie go to the doctor? It was feeling crummy.',
  'What did the ocean say to the beach? Nothing, it just waved.',
  'Why can’t a bicycle stand up by itself? It’s two-tired.',
  'What do you call cheese that isn’t yours? Nacho cheese.',
  'Why did the scarecrow win an award? He was outstanding in his field.',
  'How does a penguin build its house? Igloos it together.',
  'What do you call a fish wearing a bowtie? Sofishticated.',
  'Why did the banana go to the doctor? It wasn’t peeling well.',
  'What has hands but can’t clap? A clock.',
  'Why are ghosts bad at telling lies? You can see right through them.',
  'What did one plate say to the other? Lunch is on me.',
  'Why did the golfer bring two pairs of pants? In case he got a hole in one.',
  'What kind of tree fits in your hand? A palm tree.',
  'Why did the kid bring a ladder to school? She wanted to go to high school.',
  'What do you call a pile of cats? A meow-ntain.',
  'Why don’t skeletons fight each other? They don’t have the guts.',
  'What did the left eye say to the right eye? Between you and me, something smells.',
  'How do you make a lemon drop? Just let it fall.',
  'Why was the broom late? It over-swept.',
  'What do you call a dog that does magic? A labracadabrador.',
  'Why did the tomato blush? It saw the salad dressing.',
  'What do clouds wear under their clothes? Thunderwear.',
  'Why was the computer cold? It left its Windows open.',
  'What do you call a cow that plays the trumpet? A moo-sician.',
  'Why do bees have sticky hair? Because they use honeycombs.',
  'How does the moon cut its hair? Eclipse it.',
  'What’s a snake’s favorite subject? Hiss-tory.',
  'Why did the student eat his homework? The teacher said it was a piece of cake.',
  'What do you call a train carrying bubble gum? A chew-chew train.',
  'Why don’t oysters share their pearls? They’re shellfish.',
  'What did the stamp say to the envelope? Stick with me and we’ll go places.',
  'Why did the coin refuse to get in the wallet? It didn’t want to change.',
  'What’s a tree’s favorite drink? Root beer.',
  'Why did the owl invite friends over? It didn’t want to be owl by itself.',
  'What do you call a duck that gets all A’s? A wise quacker.',
] as const;

const dayNumber = (today: string) => Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000);

/** Today's built-in joke: the same all day, a different one tomorrow. */
export const builtInJoke = (today: string) => BUILT_IN_JOKES[((dayNumber(today) % BUILT_IN_JOKES.length) + BUILT_IN_JOKES.length) % BUILT_IN_JOKES.length]!;

/** Headlines about these are never turned into a joke. */
const SERIOUS =
  /\b(kill|killed|dead|death|dies|died|shoot|shooting|gun|war|attack|bomb|crash|disaster|flood|fire|earthquake|hurricane|storm|cancer|disease|virus|outbreak|sick|hospital|murder|crime|arrest|police|court|lawsuit|abuse|layoff|layoffs|fired|bankrupt|bankruptcy|recession|election|president|senate|congress|trump|biden|politic|vote|tariff|immigra|terror|hostage|victim|injur|suicide|drug|overdose)/i;

/** Headlines light enough to joke about: only their titles leave the app. */
export const lightHeadlines = (news: NewsItem[], max = 8) => news.filter((n) => !SERIOUS.test(n.title)).slice(0, max);

export function buildJokePrompt(news: NewsItem[], today: string): string {
  const light = lightHeadlines(news);
  return [
    `Today is ${today}. Write ONE short, clean, kid-friendly joke (ages 6 to 12): a question and a punchline, at most two sentences.`,
    light.length ? 'If one of these headlines has a light, everyday topic (food, animals, weather, shopping, technology, sports, money), base the joke on that topic:' : 'Make it about everyday life.',
    ...light.map((n) => `- ${n.title}`),
    'Never joke about people, companies losing money, politics, illness, disasters, violence or anything sad or scary.',
    'Reply with only the joke: no title, no quotes, no emoji, no explanation.',
  ].join('\n');
}

/** Gemini's answer, tidied, or null when it doesn't look like one short joke. */
export function cleanJoke(text: string): string | null {
  const joke = text
    .replace(/[*_#`>]/g, '')
    .replace(/^\s*(joke|here'?s (a|your) joke)\s*:?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["“](.*)["”]$/, '$1');
  if (joke.length < 15 || joke.length > 240) return null;
  if (SERIOUS.test(joke)) return null;
  return joke;
}
