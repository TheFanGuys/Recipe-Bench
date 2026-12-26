// Categories are personal shelf metadata, never changes to original files.
export const DEFAULT_CATEGORIES = [
 'General cooking','Baking & breads','Griddle & Blackstone','BBQ & grilling',
 'American & Southern','Mexican & Latin American','Italian & Mediterranean',
 'Asian & hibachi','European & international','Meal prep & quick meals',
 'Healthy eating & nutrition','Desserts & sweets','Preserving & canning',
 'Kitchen skills & reference','Restaurant & chef collections','Homemade pet food','Uncategorized'
];
const rules: [string,RegExp][] = [
 ['Homemade pet food',/\b(dog food|pet food|canine nutrition|homemade dog|dog cookbook|cat food)\b/i],
 ['Griddle & Blackstone',/\b(blackstone|griddle|flat[- ]top|teppanyaki)\b/i],
 ['Preserving & canning',/\b(canning|preserv(?:ing|es)|ferment(?:ing|ation)|pickling|dehydrat(?:ing|ion))\b/i],
 ['BBQ & grilling',/\b(barbecue|barbeque|bbq|grill(?:ing)?|smok(?:er|ing)|pitmaster)\b/i],
 ['Desserts & sweets',/\b(dessert|sweet treats|ice cream|pastry|cake|cookies|chocolate|confectionery)\b/i],
 ['Baking & breads',/\b(bak(?:ing|er|ery)|bread|biscuits|sourdough|pizza dough)\b/i],
 ['Asian & hibachi',/\b(asian|hibachi|chinese|japanese|thai|korean|vietnamese|wok|sushi|ramen|indian cuisine|takeout|stir[- ]fry)\b/i],
 ['Mexican & Latin American',/\b(mexican|mexico|latin american|tex[- ]mex|tacos|cuban|peruvian|argentinian)\b/i],
 ['Italian & Mediterranean',/\b(italian|italy|mediterranean|greek|pasta|risotto|sicilian|pizza)\b/i],
 ['European & international',/\b(french|spanish|spain|german|british|european|international|world cuisine|moroccan|african|middle eastern|turkish)\b/i],
 ['American & Southern',/\b(southern|cajun|creole|american cooking|american cuisine|comfort food|appalachian|soul food)\b/i],
 ['Meal prep & quick meals',/\b(meal prep|make[- ]ahead|weeknight|quick meals|one[- ]pot|30[- ]minute|slow cooker|instant pot|air fryer|sheet pan)\b/i],
 ['Healthy eating & nutrition',/\b(nutrition|healthy|health|holistic|keto|paleo|diabet(?:es|ic)|low carb|gluten[- ]free|plant[- ]based|vegan|vegetarian|anti[- ]inflammatory|healing|natural remedies)\b/i],
 ['Kitchen skills & reference',/\b(techniques|food science|kitchen organization|cooking science|culinary skills|food lab|on food and cooking|salt fat acid heat|knife skills|good eats)\b/i],
 ['Restaurant & chef collections',/\b(restaurant|chef|copycat|diners|drive[- ]ins|dives|food truck|carnival|ramsay|fieri|michelin)\b/i],
 ['General cooking',/\b(cookbook|cookery|cooking|recipes|test kitchen)\b/i]
];
export function suggestCategory(title:string,name:string,subjects:string[]=[]):string {
 const normalized=(s:string)=>s.replace(/[_]+/g,' ').replace(/\.epub$|\.pdf$/i,'');
 // Specific titles take precedence over generic publisher subjects.
 for(const source of [normalized(title),normalized(name),subjects.join(' ')]){
  const hit=rules.find(([cat,re])=>cat!=='General cooking'&&re.test(source));
  if(hit)return hit[0];
 }
 return rules[rules.length-1][1].test(title+' '+normalized(name)+' '+subjects.join(' '))?'General cooking':'Uncategorized';
}
