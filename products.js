/* Nara — example products per skin type.
 * Examples only, not sponsored. Formulas change: always check the current label.
 * flags: properties used to filter against condition flags.
 *   fragrance  – contains added fragrance / essential oils
 *   acid       – leave-on exfoliating acid (AHA/BHA/PHA)
 *   retinoid   – retinol / retinoid
 *   alcohol    – notable drying alcohol content
 */
window.NARA_PRODUCTS = {
  Oily: [
    { category: 'Cleanser', name: 'CeraVe Foaming Facial Cleanser', ingredients: ['Niacinamide', 'Ceramides', 'Hyaluronic acid'], why: 'Lifts excess oil without stripping the barrier.', flags: [] },
    { category: 'Serum', name: 'The Ordinary Niacinamide 10% + Zinc 1%', ingredients: ['Niacinamide', 'Zinc PCA'], why: 'Helps balance visible oil and the look of pores.', flags: [] },
    { category: 'Treatment', name: "Paula's Choice 2% BHA Liquid Exfoliant", ingredients: ['Salicylic acid', 'Green tea'], why: 'Oil-soluble exfoliant that works inside pores. 2–3x a week.', flags: ['acid'] },
    { category: 'Moisturizer', name: 'Neutrogena Hydro Boost Water Gel', ingredients: ['Hyaluronic acid', 'Glycerin'], why: 'Weightless gel hydration that will not feel greasy.', flags: ['fragrance'] },
    { category: 'Moisturizer', name: 'La Roche-Posay Toleriane Double Repair', ingredients: ['Ceramide-3', 'Niacinamide', 'Glycerin'], why: 'Light, fragrance-free barrier support for oily but reactive days.', flags: [] },
    { category: 'SPF', name: 'La Roche-Posay Anthelios Clear Skin SPF 60', ingredients: ['Silica', 'Perlite'], why: 'Dry-touch, mattifying finish that sits well under makeup.', flags: [] },
  ],
  Dry: [
    { category: 'Cleanser', name: 'CeraVe Hydrating Cream-to-Foam Cleanser', ingredients: ['Ceramides', 'Hyaluronic acid', 'Amino acids'], why: 'A gentle cream cleanser that leaves skin comfortable, not tight.', flags: [] },
    { category: 'Serum', name: 'The Ordinary Hyaluronic Acid 2% + B5', ingredients: ['Hyaluronic acid', 'Panthenol'], why: 'Draws water into the skin. Apply to damp skin, then seal.', flags: [] },
    { category: 'Moisturizer', name: 'CeraVe Moisturizing Cream', ingredients: ['Ceramides', 'Hyaluronic acid', 'Petrolatum'], why: 'Rich, fragrance-free cream that rebuilds the moisture barrier.', flags: ['rich'] },
    { category: 'Moisturizer', name: 'Olay Regenerist Micro-Sculpting Cream', ingredients: ['Niacinamide', 'Peptides', 'Hyaluronic acid'], why: 'Cushiony hydration for dry, maturing skin.', flags: ['fragrance', 'rich'] },
    { category: 'Treatment', name: 'The Ordinary Lactic Acid 5% + HA', ingredients: ['Lactic acid', 'Hyaluronic acid'], why: 'A mild, hydrating acid for dullness. Once a week to start.', flags: ['acid'] },
    { category: 'SPF', name: 'EltaMD UV Daily Broad-Spectrum SPF 40', ingredients: ['Zinc oxide', 'Hyaluronic acid'], why: 'Moisturizing sunscreen that does not emphasize flakes.', flags: [] },
  ],
  Combination: [
    { category: 'Cleanser', name: 'La Roche-Posay Toleriane Hydrating Gentle Cleanser', ingredients: ['Ceramide-3', 'Niacinamide', 'Glycerin'], why: 'Cleans the T-zone without over-drying the cheeks.', flags: [] },
    { category: 'Serum', name: 'The Inkey List Niacinamide', ingredients: ['Niacinamide', 'Hyaluronic acid'], why: 'Balances oil where you have it, supports the barrier where you do not.', flags: [] },
    { category: 'Treatment', name: 'Glow Recipe Watermelon Glow PHA + BHA Toner', ingredients: ['PHA', 'BHA', 'Watermelon extract'], why: 'Gentle exfoliation focused on the T-zone.', flags: ['acid', 'fragrance'] },
    { category: 'Moisturizer', name: 'Clinique Dramatically Different Moisturizing Gel', ingredients: ['Hyaluronic acid', 'Glycerin'], why: 'Oil-free gel that suits both zones.', flags: [] },
    { category: 'SPF', name: 'Beauty of Joseon Relief Sun: Rice + Probiotics SPF 50', ingredients: ['Rice extract', 'Niacinamide'], why: 'Light, comfortable texture that is neither greasy nor drying.', flags: [] },
  ],
  Normal: [
    { category: 'Cleanser', name: 'Cetaphil Gentle Skin Cleanser', ingredients: ['Glycerin', 'Niacinamide', 'Panthenol'], why: 'Simple and gentle: keeps a balanced barrier balanced.', flags: [] },
    { category: 'Serum', name: 'Timeless 20% Vitamin C + E Ferulic Acid', ingredients: ['Vitamin C', 'Vitamin E', 'Ferulic acid'], why: 'Antioxidant support for brightness, worn under SPF.', flags: [] },
    { category: 'Treatment', name: 'The Ordinary Retinol 0.2% in Squalane', ingredients: ['Retinol', 'Squalane'], why: 'A low-strength entry into retinol for texture over time.', flags: ['retinoid'] },
    { category: 'Moisturizer', name: 'Vanicream Daily Facial Moisturizer', ingredients: ['Ceramides', 'Squalane', 'Hyaluronic acid'], why: 'Clean, fragrance-free hydration without extras.', flags: [] },
    { category: 'SPF', name: 'Supergoop! Unseen Sunscreen SPF 40', ingredients: ['Avobenzone', 'Meadowfoam seed'], why: 'Invisible finish, easy to wear every day.', flags: [] },
  ],
  Sensitive: [
    { category: 'Cleanser', name: 'Vanicream Gentle Facial Cleanser', ingredients: ['Glycerin', 'Coco-glucoside'], why: 'Free of fragrance, dyes and common irritants.', flags: [] },
    { category: 'Serum', name: 'La Roche-Posay Cicaplast B5 Serum', ingredients: ['Panthenol', 'Madecassoside'], why: 'Soothing, barrier-focused serum for reactive skin.', flags: [] },
    { category: 'Moisturizer', name: 'Avène Tolerance Control Soothing Skin Recovery Cream', ingredients: ['Avène thermal water', 'Squalane'], why: 'Minimal formula designed for intolerant skin.', flags: [] },
    { category: 'Moisturizer', name: 'Aveeno Calm + Restore Oat Gel Moisturizer', ingredients: ['Colloidal oat', 'Feverfew'], why: 'Light, fragrance-free gel that calms the look of redness.', flags: [] },
    { category: 'Treatment', name: 'The Ordinary Azelaic Acid Suspension 10%', ingredients: ['Azelaic acid'], why: 'A gentler option for uneven tone. Patch test first.', flags: [] },
    { category: 'SPF', name: 'EltaMD UV Clear Broad-Spectrum SPF 46', ingredients: ['Zinc oxide', 'Niacinamide'], why: 'Mineral-based, fragrance-free and lightweight.', flags: [] },
  ],
};

/* Products for each concern from the quiz. Shown before the skin-type picks on the results page and
 * the dashboard, so the first suggestions target the problems the person actually has. */
window.NARA_CONCERN_PRODUCTS = {
  barrier: [
    { category: 'Treatment', name: 'La Roche-Posay Cicaplast Baume B5', ingredients: ['Panthenol', 'Madecassoside', 'Shea butter'], why: 'A thick, soothing balm that helps a stressed barrier recover.', flags: ['rich'] },
    { category: 'Moisturizer', name: 'CeraVe Moisturizing Cream', ingredients: ['Ceramides', 'Hyaluronic acid', 'Petrolatum'], why: 'Fragrance-free ceramides to rebuild what over-exfoliating stripped away.', flags: ['rich'] },
  ],
  dehydrated: [
    { category: 'Serum', name: 'The Ordinary Hyaluronic Acid 2% + B5', ingredients: ['Hyaluronic acid', 'Panthenol'], why: 'Pulls water into the skin. Apply to damp skin, then moisturize.', flags: [] },
    { category: 'Serum', name: 'Hada Labo Gokujyun Premium Hyaluronic Lotion', ingredients: ['Hyaluronic acid', 'Glycerin'], why: 'A watery hydrating lotion you can layer two or three times.', flags: [] },
  ],
  acne: [
    { category: 'Treatment', name: "Paula's Choice 2% BHA Liquid Exfoliant", ingredients: ['Salicylic acid', 'Green tea'], why: 'Works inside pores to clear the build-up behind breakouts. 2–3 nights a week.', flags: ['acid'] },
    { category: 'Treatment', name: 'The Ordinary Azelaic Acid Suspension 10%', ingredients: ['Azelaic acid'], why: 'Calms breakouts and redness, and helps marks fade. Gentle enough for sensitive skin.', flags: [] },
  ],
  texture: [
    { category: 'Treatment', name: 'The Ordinary Lactic Acid 5% + HA', ingredients: ['Lactic acid', 'Hyaluronic acid'], why: 'A mild acid that smooths rough patches. Start twice a week.', flags: ['acid'] },
    { category: 'Treatment', name: "Paula's Choice 2% BHA Liquid Exfoliant", ingredients: ['Salicylic acid', 'Green tea'], why: 'Clears the clogged pores behind small bumps.', flags: ['acid'] },
  ],
  dull: [
    { category: 'Serum', name: 'La Roche-Posay Pure Vitamin C10 Serum', ingredients: ['Vitamin C', 'Salicylic acid', 'Neurosensine'], why: 'Brightens and defends against daily UV and pollution. Mornings, before SPF.', flags: ['acid'] },
    { category: 'Treatment', name: 'The Ordinary Lactic Acid 5% + HA', ingredients: ['Lactic acid', 'Hyaluronic acid'], why: 'Lifts the dull surface layer once or twice a week.', flags: ['acid'] },
  ],
  pigment: [
    { category: 'Serum', name: 'Good Molecules Discoloration Correcting Serum', ingredients: ['Tranexamic acid', 'Niacinamide'], why: 'Targets dark marks without strong acids.', flags: [] },
    { category: 'Treatment', name: 'The Ordinary Azelaic Acid Suspension 10%', ingredients: ['Azelaic acid'], why: 'Helps marks left by breakouts fade over time.', flags: [] },
  ],
};

/* Extra products used by ingredient matching, so less common mixes of traits still get good options.
 * Not tied to one skin type: every product in this file is scored for every person. */
window.NARA_EXTRA_PRODUCTS = [
  { category: 'Cleanser', name: 'CeraVe Hydrating Facial Cleanser', ingredients: ['Ceramides', 'Hyaluronic acid', 'Glycerin'], why: 'A lotion cleanser that cleans without stripping dry or eczema-prone skin.', flags: [] },
  { category: 'Cleanser', name: 'CeraVe Acne Foaming Cream Cleanser', ingredients: ['Benzoyl peroxide 4%', 'Niacinamide', 'Hyaluronic acid'], why: 'A wash-off benzoyl peroxide cleanser: short contact, less drying than a leave-on.', flags: [] },
  { category: 'Moisturizer', name: 'Aveeno Eczema Therapy Daily Moisturizing Cream', ingredients: ['Colloidal oatmeal', 'Ceramides'], why: 'Fragrance-free oat cream made for itchy, eczema-prone skin.', flags: ['rich'] },
  { category: 'Serum', name: 'SKIN1004 Madagascar Centella Ampoule', ingredients: ['Centella asiatica'], why: 'A light, soothing serum for redness and a stressed barrier.', flags: [] },
  { category: 'Serum', name: 'The Ordinary Multi-Peptide + HA Serum', ingredients: ['Peptides', 'Hyaluronic acid'], why: 'Peptides and hydration for firmness and fine lines, gentle enough for most skin.', flags: [] },
  { category: 'Treatment', name: 'Differin Adapalene Gel 0.1%', ingredients: ['Adapalene'], why: 'A retinoid for breakouts, sold over the counter. Start every third night.', flags: ['retinoid'] },
];

/* ---------- Ingredient guide ----------
 * Each ingredient lists how much it helps each skin need (helps) and how much care it needs for
 * each need (care), on a 0–3 scale. Nara scores every ingredient against a person's whole profile
 * (type, T-zone vs cheeks, sensitivity, concerns, conditions, goals), so any mix of traits gets its
 * own guide, and products are ranked by the ingredients they contain.
 * match: lowercase text that identifies the ingredient in a product's ingredient list.
 * learn: the matching card in Learn → Ingredients, if there is one. */
window.NARA_INGREDIENTS = {
  sunscreen: { name: 'Sunscreen filters', learn: 'Sunscreen filters', match: ['avobenzone', 'octocrylene', 'homosalate', 'spf'],
    does: 'Blocks the UV that causes most visible aging, dark marks and burning.', helps: { protect: 3, pigment: 1.5, aging: 1.5 }, care: {} },
  zinc: { name: 'Zinc oxide', learn: 'Sunscreen filters', match: ['zinc oxide'],
    does: 'A mineral sunscreen filter that sits on the skin. Usually the gentlest choice for reactive skin.', helps: { protect: 3, sensitive: 2, rosacea: 2, eczema: 1, pigment: 1.5, aging: 1 }, care: {} },
  glycerin: { name: 'Glycerin', learn: 'Glycerin', match: ['glycerin'],
    does: 'Pulls water into the skin. Simple, gentle and well studied.', helps: { dehydrated: 2, dry: 1, barrier: 1, balance: 1, sensitive: 0.5 }, care: {} },
  hyaluronic: { name: 'Hyaluronic acid', learn: 'Hyaluronic acid', match: ['hyaluronic', 'sodium hyaluronate', 'ha'],
    does: 'Holds water in the outer skin for light, oil-free hydration.', helps: { dehydrated: 3, dry: 1.5, oil: 1, balance: 1, aging: 0.5 }, care: {} },
  ceramides: { name: 'Ceramides', learn: 'Ceramides', match: ['ceramide'],
    does: "The lipids your barrier is made of. They help it hold water and keep irritants out.", helps: { barrier: 3, dry: 2.5, eczema: 3, sensitive: 2, psoriasis: 1.5, dehydrated: 1, rosacea: 1 }, care: {} },
  petrolatum: { name: 'Petrolatum', learn: 'Petrolatum', match: ['petrolatum', 'petroleum'],
    does: 'Seals water in. One of the most effective ingredients for very dry, cracked skin.', helps: { dry: 2, barrier: 2.5, eczema: 2.5, psoriasis: 2 }, care: { oil: 1.5, acne: 1 },
    careNote: 'Heavy on oily or breakout-prone areas. Keep it to dry patches or nights.' },
  squalane: { name: 'Squalane', learn: 'Squalane', match: ['squalane'],
    does: 'A light, skin-like oil that softens without feeling greasy.', helps: { dry: 2, sensitive: 1, barrier: 1, balance: 1, aging: 0.5 }, care: {} },
  shea: { name: 'Shea butter', match: ['shea'],
    does: 'A rich butter that cushions and seals very dry skin.', helps: { dry: 2, eczema: 1.5, barrier: 1.5 }, care: { oil: 1.5, acne: 1 },
    careNote: 'Rich enough to feel heavy on oily or breakout-prone areas.' },
  panthenol: { name: 'Panthenol (vitamin B5)', match: ['panthenol', 'b5'],
    does: 'Soothes and helps a stressed barrier recover.', helps: { barrier: 2, sensitive: 2, eczema: 1, rosacea: 1.5, dehydrated: 1 }, care: {} },
  centella: { name: 'Centella asiatica', match: ['centella', 'madecassoside'],
    does: 'A calming plant extract that eases redness and supports healing.', helps: { sensitive: 2, barrier: 2, rosacea: 2, acne: 0.5 }, care: {} },
  oat: { name: 'Colloidal oatmeal', match: ['colloidal oat', 'oatmeal', 'oat'],
    does: 'Finely ground oat that calms itch and dryness. A classic for eczema.', helps: { eczema: 2.5, sensitive: 2, rosacea: 1, psoriasis: 1, allergy: 0.5, dry: 1 }, care: {} },
  niacinamide: { name: 'Niacinamide', learn: 'Niacinamide', match: ['niacinamide'],
    does: 'Vitamin B3. Balances oil, strengthens the barrier and fades marks. Gentle for most skin.', helps: { oil: 2.5, acne: 1.5, pigment: 2, barrier: 1.5, dull: 1, aging: 1, rosacea: 1, texture: 0.5 }, care: {} },
  zincpca: { name: 'Zinc PCA', match: ['zinc pca'],
    does: 'Helps keep oil and the look of shine in check.', helps: { oil: 2, acne: 1.5 }, care: {} },
  salicylic: { name: 'Salicylic acid (BHA)', learn: 'Salicylic acid', match: ['salicylic', 'bha'], kind: 'acid',
    does: 'An oil-soluble exfoliant that clears inside pores.', helps: { acne: 3, oil: 2.5, texture: 2 }, care: { sensitive: 1.5, barrier: 3, eczema: 3, rosacea: 3, dry: 1.5 },
    careNote: 'Start twice a week, only where you break out or get shiny.' },
  lactic: { name: 'Lactic acid (AHA)', learn: 'Glycolic and lactic acid', match: ['lactic'], kind: 'acid',
    does: 'A gentle surface exfoliant that also hydrates.', helps: { texture: 2, dull: 2.5, dry: 1, pigment: 1 }, care: { sensitive: 1.5, barrier: 3, eczema: 3, rosacea: 3 },
    careNote: 'Once a week to start, never on the same night as a retinoid.' },
  pha: { name: 'PHA', match: ['pha'], kind: 'acid',
    does: 'The gentlest exfoliating acid: larger molecules, slower and softer.', helps: { texture: 1.5, dull: 1, sensitive: 0.5 }, care: { barrier: 2, eczema: 2, rosacea: 1.5 },
    careNote: 'Gentle, but still an acid. Twice a week at most.' },
  retinoid: { name: 'Retinoids', learn: 'Retinoids', match: ['retinol', 'retinal', 'adapalene', 'retinoid'], kind: 'retinoid',
    does: 'Speeds up cell turnover: fewer clogged pores, smoother texture and softer lines over months.', helps: { aging: 3, texture: 2, acne: 2, pigment: 1, dull: 1 }, care: { sensitive: 2, barrier: 3, eczema: 3, rosacea: 2.5, dry: 1 },
    careNote: 'Start every third night, pea-sized, over moisturizer if your skin is dry. Not during pregnancy.' },
  vitc: { name: 'Vitamin C', learn: 'Vitamin C', match: ['vitamin c', 'ascorbic'],
    does: 'An antioxidant that brightens and helps fade marks, best in the morning under SPF.', helps: { dull: 3, pigment: 2.5, aging: 1.5 }, care: { sensitive: 1, barrier: 1.5, rosacea: 1 },
    careNote: 'Strong forms can sting. Try a lower strength if it tingles.' },
  antioxidant: { name: 'Antioxidants (vitamin E, ferulic acid)', match: ['vitamin e', 'ferulic'],
    does: 'Antioxidants that steady vitamin C and support it.', helps: { aging: 0.5, dull: 0.5 }, care: {} },
  azelaic: { name: 'Azelaic acid', learn: 'Azelaic acid', match: ['azelaic'],
    does: 'Calms breakouts and redness and fades marks. Gentle enough for many sensitive skins.', helps: { acne: 2.5, rosacea: 3, pigment: 2.5, sensitive: 1, texture: 1 }, care: { barrier: 1 },
    careNote: 'Can tingle for the first week or two.' },
  tranexamic: { name: 'Tranexamic acid', match: ['tranexamic'],
    does: 'Targets stubborn dark marks and uneven tone.', helps: { pigment: 3 }, care: {} },
  benzoyl: { name: 'Benzoyl peroxide', learn: 'Benzoyl peroxide', match: ['benzoyl'],
    does: 'Kills the bacteria behind inflamed breakouts.', helps: { acne: 3 }, care: { dry: 1.5, sensitive: 1.5, eczema: 2, rosacea: 2, barrier: 2 },
    careNote: 'Use a wash or short contact first. It can bleach towels and pillowcases.' },
  peptides: { name: 'Peptides', learn: 'Peptides', match: ['peptide'],
    does: 'Small protein pieces that support firmness and fine lines, without irritation.', helps: { aging: 2, dry: 0.5 }, care: {} },
  soothing: { name: 'Calming extracts (green tea, feverfew)', match: ['green tea', 'feverfew'],
    does: 'Plant extracts that calm the look of redness.', helps: { rosacea: 1.5, sensitive: 1, acne: 0.5 }, care: {} },
  fragrance: { name: 'Fragrance (including essential oils)', learn: 'Fragrance', match: [], flag: 'fragrance',
    does: 'Makes a product smell nice. Does nothing for your skin.', helps: {}, care: { sensitive: 3, eczema: 3, rosacea: 3, allergy: 3, barrier: 2, psoriasis: 2 },
    careNote: 'One of the most common triggers for reactive skin. Look for "fragrance-free".' },
  rich: { name: 'Rich, heavy texture', match: [], flag: 'rich', hidden: true,
    does: 'A thick cream or balm.', helps: { dry: 1.5, eczema: 1, psoriasis: 1, barrier: 0.5 }, care: { oil: 1.5, acne: 1.5 } },
  alcohol: { name: 'Drying alcohol', match: ['alcohol denat'], flag: 'alcohol',
    does: 'Makes products feel light and dry fast.', helps: {}, care: { dry: 2, sensitive: 2, rosacea: 2.5, barrier: 2, eczema: 2 },
    careNote: 'High on the list, it dries and stings. Fatty alcohols like cetyl alcohol are fine.' },
};
