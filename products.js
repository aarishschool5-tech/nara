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
    { category: 'Moisturizer', name: 'CeraVe Moisturizing Cream', ingredients: ['Ceramides', 'Hyaluronic acid', 'Petrolatum'], why: 'Rich, fragrance-free cream that rebuilds the moisture barrier.', flags: [] },
    { category: 'Moisturizer', name: 'Olay Regenerist Micro-Sculpting Cream', ingredients: ['Niacinamide', 'Peptides', 'Hyaluronic acid'], why: 'Cushiony hydration for dry, maturing skin.', flags: ['fragrance'] },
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
    { category: 'Treatment', name: 'La Roche-Posay Cicaplast Baume B5', ingredients: ['Panthenol', 'Madecassoside', 'Shea butter'], why: 'A thick, soothing balm that helps a stressed barrier recover.', flags: [] },
    { category: 'Moisturizer', name: 'CeraVe Moisturizing Cream', ingredients: ['Ceramides', 'Hyaluronic acid', 'Petrolatum'], why: 'Fragrance-free ceramides to rebuild what over-exfoliating stripped away.', flags: [] },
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
