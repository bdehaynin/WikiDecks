/**
 * lib/article-question-banks.ts
 * ---------------------------------------------------------------------------
 * Word lists behind `article-questions.ts`: what an answer can be, grouped so
 * that wrong options are always the same kind of thing as the right one.
 */

/** Country, the nationality words for it (";"-separated), by region. */
const COUNTRY_LINES: Readonly<Record<string, string>> = {
  westernEurope:
    'France:French|Germany:German|Netherlands:Dutch|Belgium:Belgian|Switzerland:Swiss|Austria:Austrian|Luxembourg:Luxembourgish;Luxembourgian|Italy:Italian|Spain:Spanish|Portugal:Portuguese|Ireland:Irish|United Kingdom:British;English;Scottish;Welsh;Northern Irish|Malta:Maltese|San Marino:Sanmarinese|Monaco:Monegasque|Andorra:Andorran|Liechtenstein:Liechtensteiner',
  northernEurope:
    'Sweden:Swedish|Norway:Norwegian|Denmark:Danish|Finland:Finnish|Iceland:Icelandic|Estonia:Estonian|Latvia:Latvian|Lithuania:Lithuanian',
  easternEurope:
    'Poland:Polish|Czech Republic:Czech|Slovakia:Slovak|Hungary:Hungarian|Romania:Romanian|Bulgaria:Bulgarian|Greece:Greek|Serbia:Serbian|Croatia:Croatian|Slovenia:Slovene;Slovenian|Bosnia and Herzegovina:Bosnian|Montenegro:Montenegrin|Kosovo:Kosovan;Kosovar|Albania:Albanian|North Macedonia:Macedonian|Moldova:Moldovan|Ukraine:Ukrainian|Belarus:Belarusian|Russia:Russian|Cyprus:Cypriot',
  middleEast:
    'Turkey:Turkish|Iran:Iranian|Iraq:Iraqi|Israel:Israeli|Jordan:Jordanian|Lebanon:Lebanese|Syria:Syrian|Saudi Arabia:Saudi;Saudi Arabian|Yemen:Yemeni|Oman:Omani|Qatar:Qatari|Kuwait:Kuwaiti|Bahrain:Bahraini|United Arab Emirates:Emirati|Armenia:Armenian|Azerbaijan:Azerbaijani|Georgia:Georgian',
  asia: 'Japan:Japanese|China:Chinese|South Korea:South Korean|North Korea:North Korean|Taiwan:Taiwanese|Mongolia:Mongolian|Vietnam:Vietnamese|Thailand:Thai|Cambodia:Cambodian|Laos:Laotian|Myanmar:Burmese|Malaysia:Malaysian|Singapore:Singaporean|Indonesia:Indonesian|Philippines:Filipino;Filipina;Philippine|India:Indian|Pakistan:Pakistani|Bangladesh:Bangladeshi|Sri Lanka:Sri Lankan|Nepal:Nepalese;Nepali|Bhutan:Bhutanese|Afghanistan:Afghan|Kazakhstan:Kazakhstani;Kazakh|Uzbekistan:Uzbekistani;Uzbek|Kyrgyzstan:Kyrgyzstani;Kyrgyz|Tajikistan:Tajikistani;Tajik|Turkmenistan:Turkmen',
  oceania:
    'Australia:Australian|New Zealand:New Zealand|Papua New Guinea:Papua New Guinean|Fiji:Fijian|Samoa:Samoan|Tonga:Tongan',
  northAmerica:
    'United States:American|Canada:Canadian|Mexico:Mexican|Cuba:Cuban|Jamaica:Jamaican|Haiti:Haitian|Dominican Republic:Dominican|Guatemala:Guatemalan|Honduras:Honduran|Nicaragua:Nicaraguan|Costa Rica:Costa Rican|Panama:Panamanian|El Salvador:Salvadoran|Bahamas:Bahamian|Barbados:Barbadian|Trinidad and Tobago:Trinidadian',
  southAmerica:
    'Brazil:Brazilian|Argentina:Argentine;Argentinian|Chile:Chilean|Peru:Peruvian|Colombia:Colombian|Venezuela:Venezuelan|Ecuador:Ecuadorian|Bolivia:Bolivian|Paraguay:Paraguayan|Uruguay:Uruguayan|Guyana:Guyanese|Suriname:Surinamese',
  africa:
    'Egypt:Egyptian|Morocco:Moroccan|Algeria:Algerian|Tunisia:Tunisian|Libya:Libyan|Sudan:Sudanese|South Sudan:South Sudanese|Ethiopia:Ethiopian|Eritrea:Eritrean|Somalia:Somali|Kenya:Kenyan|Uganda:Ugandan|Tanzania:Tanzanian|Rwanda:Rwandan|Burundi:Burundian|Nigeria:Nigerian|Ghana:Ghanaian|Senegal:Senegalese|Mali:Malian|Ivory Coast:Ivorian|Cameroon:Cameroonian|Gabon:Gabonese|Togo:Togolese|Benin:Beninese|Liberia:Liberian|Sierra Leone:Sierra Leonean|Gambia:Gambian|Burkina Faso:Burkinabé|South Africa:South African|Namibia:Namibian|Botswana:Botswanan|Zimbabwe:Zimbabwean|Zambia:Zambian|Mozambique:Mozambican|Angola:Angolan|Madagascar:Malagasy|Malawi:Malawian|Mauritius:Mauritian',
};

export interface Country {
  name: string;
  demonyms: readonly string[];
  region: string;
}

export const COUNTRIES: readonly Country[] = Object.entries(COUNTRY_LINES).flatMap(
  ([region, line]) =>
    line.split('|').map((entry) => {
      const [name = '', demonyms = ''] = entry.split(':');
      return { name, demonyms: demonyms.split(';'), region };
    }),
);

/** Other names a description uses for a country. */
export const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  'U.S.': 'United States',
  US: 'United States',
  USA: 'United States',
  UK: 'United Kingdom',
  England: 'United Kingdom',
  Scotland: 'United Kingdom',
  Wales: 'United Kingdom',
  'Northern Ireland': 'United Kingdom',
  Czechia: 'Czech Republic',
  'The Gambia': 'Gambia',
  'The Bahamas': 'Bahamas',
};

export const US_STATES = (
  'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|' +
  'Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|' +
  'Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|' +
  'New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|' +
  'South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|' +
  'Wisconsin|Wyoming'
).split('|');

/**
 * Jobs, grouped by field. Lines hold jobs that can stand as options against
 * each other; "=" joins names for the same job (the first one is shown).
 */
const OCCUPATION_LINES: readonly string[] = [
  'actor=actress|film director=filmmaker=director|film producer=producer|screenwriter|comedian|singer=vocalist|dancer|choreographer|television presenter=presenter=news presenter=television host|stunt performer|model|puppeteer',
  'composer|conductor|pianist|guitarist|violinist|cellist|drummer|bassist|saxophonist|trumpeter|organist|singer=vocalist=soprano=tenor=baritone|rapper|songwriter=singer-songwriter|record producer=producer=DJ|bandleader|opera singer|music critic',
  'novelist=author=writer|poet|playwright=dramatist|journalist=columnist=reporter|literary critic|translator|publisher|essayist|editor|cartoonist|biographer|librarian|lexicographer',
  'painter=artist|sculptor|architect|photographer|illustrator|engraver|potter=ceramist|fashion designer|art historian|animator|graphic designer|weaver',
  'physicist|chemist|biologist|astronomer|mathematician|geologist|botanist|zoologist=entomologist|meteorologist|computer scientist=programmer|engineer|geneticist|statistician|paleontologist',
  'physician=doctor|surgeon|psychologist=psychiatrist|physiologist|pharmacist|dentist|nurse|veterinarian|neurologist|epidemiologist',
  'historian|philosopher|economist|linguist=philologist|archaeologist|sociologist|anthropologist|theologian|geographer|political scientist|orientalist|classicist',
  'politician=statesman|diplomat=ambassador|lawyer=attorney|judge=jurist|trade unionist|civil servant|activist=human rights activist|revolutionary|police officer|spy',
  'businessman=businesswoman=entrepreneur=businessperson=industrialist|banker=financier|merchant|inventor|chef|farmer|philanthropist|publisher|economist',
  'army officer=general=soldier=military officer|naval officer=admiral=sailor=Navy admiral|fighter pilot=aviator=pilot|explorer|astronaut=cosmonaut|spy|privateer=pirate|mountaineer=mountain climber|sea captain|military engineer',
  'bishop=prelate=archbishop|theologian|missionary|monk|priest=clergyman|hymn writer|rabbi|nun|saint|pope=cardinal',
  'footballer=association footballer|cricketer|rugby player=rugby union player=rugby league footballer=rugby league player|tennis player|golfer|basketball player|ice hockey player|volleyball player|handball player|baseball player=baseball pitcher|field hockey player|American football player|badminton player|table tennis player|Australian rules footballer|Gaelic footballer=hurler',
  'cyclist=bicycle racer=road bicycle racer=racing cyclist|swimmer|sprinter=runner=long-distance runner=middle-distance runner=athlete=track and field athlete|boxer|wrestler=professional wrestler|rower|gymnast|figure skater|skier=alpine skier=cross-country skier|fencer|judoka|weightlifter|sport shooter|archer|canoeist|racing driver=racing car driver=Formula One driver|motorcycle racer|jockey|speed skater|ski jumper|biathlete|bobsledder|diver|triathlete|chess player=chess master',
];

/** Each field as jobs, each job as its names. */
export const OCCUPATIONS: ReadonlyArray<ReadonlyArray<readonly string[]>> = OCCUPATION_LINES.map(
  (line) => line.split('|').map((job) => job.split('=')),
);

/** Living things. The first list is broad groups; the others are kinds within one of them. */
const LIVING_LINES: readonly string[] = [
  'plant=flowering plant=perennial=herb|fungus|insect|mollusc=mollusk|fish|bird|mammal|reptile|amphibian|crustacean|arachnid|bacterium=bacteria|alga|worm|dinosaur',
  'moth|butterfly=butterflies|beetle=beetles|fly=flies|ant=ants|bee=bees|wasp=wasps|dragonfly|grasshopper|cricket|cockroach|cicada|termite|mosquito|aphid',
  'spider=spiders|scorpion|tick|mite|harvestman|millipede|centipede',
  'gastropod=snail=sea snail=land snail=sea slug|bivalve=clam|octopus|squid|chiton|ammonite',
  'shrimp|crab|lobster|crayfish|barnacle|krill|amphipod|isopod|copepod',
  'tree|shrub|grass|orchid|fern|moss|cactus|vine|palm|succulent',
  'mushroom|lichen|yeast|mould=mold',
  'shark|ray|catfish|eel|cichlid|goby|carp|salmon',
  'lizard|snake|turtle=tortoise|crocodile|gecko|skink',
  'frog=toad|salamander|newt|caecilian',
  'rodent|bat|monkey|deer|whale|antelope|marsupial|shrew|seal',
  'owl|parrot|duck|eagle|pigeon|warbler|finch|woodpecker|hummingbird|heron',
];
export const LIVING_THINGS: ReadonlyArray<ReadonlyArray<readonly string[]>> = LIVING_LINES.map(
  (line) => line.split('|').map((kind) => kind.split('=')),
);

/** Sports, with the words that name them. Longer names are looked for first. */
export const SPORTS: ReadonlyArray<readonly [string, RegExp]> = [
  ['American football', /\b(?:American football|gridiron|NFL|college football)\b/i],
  ['Australian rules football', /\bAustralian rules\b/i],
  ['Gaelic games', /\b(?:Gaelic|hurling)\b/i],
  ['Rugby', /\brugby\b/i],
  ['Table tennis', /\btable tennis\b/i],
  ['Tennis', /\btennis\b/i],
  ['Ice hockey', /\bice hockey|\bNHL\b/i],
  ['Field hockey', /\bfield hockey\b/i],
  ['Basketball', /\b(?:basketball|NBA|WNBA)\b/i],
  ['Volleyball', /\bvolleyball\b/i],
  ['Handball', /\bhandball\b/i],
  ['Baseball', /\bbaseball\b/i],
  ['Cricket', /\b(?:cricket|cricketer)\b/i],
  ['Golf', /\bgolf(?:er)?\b/i],
  ['Badminton', /\bbadminton\b/i],
  ['Cycling', /\b(?:cycling|cyclist|bicycle racer?|Tour de France)\b/i],
  ['Motorsport', /\b(?:motor rac\w+|Formula \w+|racing driver|NASCAR|motorsport)\b/i],
  ['Boxing', /\b(?:boxing|boxer)\b/i],
  ['Wrestling', /\b(?:wrestling|wrestler)\b/i],
  ['Swimming', /\b(?:swimming|swimmer)\b/i],
  ['Football (soccer)', /\b(?:association football|soccer|footballer|FIFA|UEFA|football club)\b/i],
];

/** Kinds of works and of places, for "What is it?" questions. */
export const WORKS: ReadonlyArray<readonly [string, RegExp]> = [
  [
    'A television series',
    /\b(?:television|TV) (?:\w+ ){0,2}(?:series|program|programme|show|sitcom|drama)\b/i,
  ],
  ['A film', /\bfilm$|\bfilm (?:by|directed)\b/i],
  ['A studio album', /\balbum\b/i],
  ['A song', /\b(?:song|single)\b/i],
  ['A novel', /\bnovel\b/i],
  ['A video game', /\bvideo game\b/i],
  ['A painting', /\bpainting\b/i],
  ['A sculpture', /\bsculpture\b/i],
  ['An opera', /\bopera\b/i],
  ['A stage play', /\bplay (?:by|written)\b/i],
  ['A magazine', /\bmagazine\b/i],
  ['A newspaper', /\bnewspaper\b/i],
  ['A radio station', /\bradio station\b/i],
  ['A record label', /\brecord label\b/i],
  ['A poem', /\bpoem\b/i],
];
export const FEATURES: ReadonlyArray<readonly [string, RegExp]> = [
  ['A river', /\b(?:river|stream|creek|tributary)\b/i],
  ['A mountain', /\b(?:mountain|peak|summit)\b(?! range)/i],
  ['A lake', /\b(?:lake|reservoir)\b/i],
  ['An island', /\bisland\b/i],
  ['A village', /\b(?:village|hamlet|selo)\b/i],
  ['A railway station', /\b(?:railway|train|metro|subway) station\b/i],
  ['A church', /\b(?:church|cathedral|chapel|basilica)\b/i],
  ['A castle', /\b(?:castle|fortress|citadel)\b/i],
  ['A museum', /\bmuseum\b/i],
  ['A bridge', /\bbridge\b/i],
  ['A stadium', /\b(?:stadium|arena)\b/i],
  ['A school', /\b(?:high|public|primary|secondary|independent|private) school\b/i],
  ['A hospital', /\bhospital\b/i],
  ['A prison', /\bprison\b/i],
  ['A national park', /\b(?:national|provincial|state) park\b/i],
  ['A cave', /\bcave\b/i],
  ['A waterfall', /\bwaterfall\b/i],
  ['A cemetery', /\bcemetery\b/i],
  ['An airport', /\bairport\b/i],
];

/** Wars by the year they began, so wrong options come from the same era. */
export const WARS: ReadonlyArray<readonly [string, number]> = [
  ['Peloponnesian War', -431],
  ['First Punic War', -264],
  ['Second Punic War', -218],
  ['Third Mithridatic War', -73],
  ['Gallic Wars', -58],
  ['First Crusade', 1096],
  ['Third Crusade', 1189],
  ["Hundred Years' War", 1337],
  ['Wars of the Roses', 1455],
  ['Italian Wars', 1494],
  ["Eighty Years' War", 1568],
  ["Thirty Years' War", 1618],
  ['English Civil War', 1642],
  ['Franco-Dutch War', 1672],
  ["Nine Years' War", 1688],
  ['Great Northern War', 1700],
  ['War of the Spanish Succession', 1701],
  ['War of the Austrian Succession', 1740],
  ["Seven Years' War", 1756],
  ['American Revolutionary War', 1775],
  ['French Revolutionary Wars', 1792],
  ['Napoleonic Wars', 1803],
  ['Peninsular War', 1807],
  ['War of 1812', 1812],
  ['Mexican–American War', 1846],
  ['Crimean War', 1853],
  ['American Civil War', 1861],
  ['Austro-Prussian War', 1866],
  ['Franco-Prussian War', 1870],
  ['Spanish–American War', 1898],
  ['Second Boer War', 1899],
  ['Russo-Japanese War', 1904],
  ['World War I', 1914],
  ['Russian Civil War', 1917],
  ['Spanish Civil War', 1936],
  ['Second Sino-Japanese War', 1937],
  ['World War II', 1939],
  ['Korean War', 1950],
  ['Vietnam War', 1955],
  ['Iran–Iraq War', 1980],
  ['Falklands War', 1982],
  ['Gulf War', 1990],
];
