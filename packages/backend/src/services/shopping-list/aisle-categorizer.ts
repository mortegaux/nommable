/**
 * Aisle categorizer for shopping-list items generated from meal plans
 * (issue #22). Mirrors the frontend's AISLE_CATEGORIES names so server-side
 * categories and client-side aisle grouping stay in sync. Keyword lists are a
 * condensed version of the frontend's CATEGORY_KEYWORDS — the frontend keeps
 * its fuzzy (Fuse.js) guesser for manual adds; this is the deterministic
 * path for generated items.
 */

const AISLE_KEYWORDS: { category: string; keywords: string[] }[] = [
  {
    category: 'Seafood',
    keywords: [
      'fish', 'salmon', 'tuna', 'shrimp', 'cod', 'tilapia', 'crab', 'lobster',
      'scallop', 'mussel', 'clam', 'oyster', 'sushi', 'sardine', 'anchovy',
      'halibut', 'trout', 'snapper', 'catfish', 'anchovies',
    ],
  },
  {
    category: 'Meat',
    keywords: [
      'chicken', 'beef', 'pork', 'turkey', 'bacon', 'sausage', 'ham', 'steak',
      'ribs', 'lamb', 'veal', 'tenderloin', 'brisket', 'pepperoni', 'salami',
      'chorizo', 'duck', 'ground meat', 'deli', 'prosciutto',
    ],
  },
  {
    category: 'Dairy',
    keywords: [
      'milk', 'cheese', 'butter', 'yogurt', 'yoghurt', 'cream', 'creamer',
      'egg', 'eggs', 'mozzarella', 'cheddar', 'parmesan', 'gouda', 'brie',
      'feta', 'ricotta', 'kefir', 'sour cream', 'cream cheese', 'half and half',
    ],
  },
  {
    category: 'Frozen',
    keywords: [
      'ice cream', 'frozen', 'popsicle', 'gelato', 'sorbet', 'pizza',
      'waffle', 'tv dinner',
    ],
  },
  {
    category: 'Bakery',
    keywords: [
      'hamburger bun', 'hot dog bun', 'english muffin',
      'bread', 'bagel', 'croissant', 'muffin', 'donut', 'doughnut', 'baguette',
      'tortilla', 'pita', 'roll', 'cake', 'pie', 'pastry', 'biscuit',
      'scone', 'focaccia', 'ciabatta', 'naan', 'buns', 'bun',
    ],
  },
  {
    category: 'Beverages',
    keywords: [
      'coffee', 'tea', 'chai', 'espresso', 'latte', 'juice', 'soda', 'cola',
      'water', 'seltzer', 'lemonade', 'kombucha', 'beer', 'wine', 'sparkling',
      'energy drink', 'smoothie',
    ],
  },
  {
    category: 'Snacks',
    keywords: [
      'chips', 'crackers', 'pretzel', 'popcorn', 'nuts', 'almonds', 'peanuts',
      'cashews', 'granola', 'chocolate', 'candy', 'cookie', 'cookies',
      'trail mix', 'jerky', 'hummus', 'salsa', 'dip', 'guacamole', 'rice cake',
    ],
  },
  {
    category: 'Produce',
    keywords: [
      'lettuce', 'tomato', 'tomatoes', 'onion', 'onions', 'potato', 'potatoes',
      'carrot', 'carrots', 'celery', 'cucumber', 'spinach', 'kale', 'broccoli',
      'cauliflower', 'garlic', 'ginger', 'lemon', 'lime', 'avocado', 'strawberry',
      'blueberry', 'raspberry', 'grape', 'grapes', 'melon', 'peach', 'pear',
      'plum', 'cabbage', 'zucchini', 'squash', 'mushroom', 'mushrooms',
      'asparagus', 'corn', 'peas', 'beans', 'green beans', 'cilantro', 'parsley',
      'basil', 'mint', 'dill', 'arugula', 'leek', 'radish', 'beet', 'artichoke',
      'eggplant', 'okra', 'apple', 'apples', 'banana', 'bananas', 'orange',
      'oranges', 'pineapple', 'mango', 'kiwi', 'papaya', 'coconut', 'cherry',
      'apricot', 'fig', 'salad', 'herb', 'herbs', 'sprouts', 'sweet potato',
    ],
  },
  {
    category: 'Pantry',
    keywords: [
      'chicken broth', 'beef broth', 'vegetable broth', 'chicken stock',
      'beef stock', 'vegetable stock',
      'flour', 'sugar', 'salt', 'pepper', 'rice', 'pasta', 'spaghetti',
      'macaroni', 'penne', 'fusilli', 'ziti', 'linguine', 'noodles', 'couscous',
      'gnocchi', 'lasagna', 'cereal', 'oatmeal', 'oats', 'lentils', 'chickpeas',
      'canned', 'soup', 'broth', 'stock', 'sauce', 'marinara', 'ketchup',
      'mustard', 'mayonnaise', 'mayo', 'olive oil', 'vegetable oil', 'oil',
      'vinegar', 'soy sauce', 'hot sauce', 'spice', 'spices', 'cinnamon',
      'cumin', 'paprika', 'oregano', 'turmeric', 'curry', 'vanilla', 'yeast',
      'cornstarch', 'breadcrumbs', 'syrup', 'maple syrup', 'honey', 'jam',
      'jelly', 'peanut butter', 'baking powder', 'baking soda', 'chocolate chips',
      'olives', 'pickles', 'capers', 'bay leaf', 'chili powder', 'garlic powder',
      'onion powder', 'coconut milk', 'beans', 'black beans', 'kidney beans',
    ],
  },
];

/**
 * Deterministic aisle categorization. Substring matching with
 * longest-match-wins so multi-word phrases take precedence: "chicken broth"
 * lands in Pantry (not Meat via "chicken"), "ice cream" in Frozen (not Dairy
 * via "cream"), "hamburger bun" in Bakery (not Meat via "ham"). Returns
 * undefined when nothing matches so callers can fall back to their own
 * default ('Other').
 */
export function categorizeAisle(name: string): string | undefined {
  const lowered = name.toLowerCase().trim();
  if (!lowered) return undefined;
  let bestCategory: string | undefined;
  let bestLength = 0;
  for (const { category, keywords } of AISLE_KEYWORDS) {
    for (const keyword of keywords) {
      if (lowered.includes(keyword) && keyword.length > bestLength) {
        bestCategory = category;
        bestLength = keyword.length;
      }
    }
  }
  return bestCategory;
}
