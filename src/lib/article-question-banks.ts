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

/** Played by clubs: golf is no wrong answer to believe for a league. */
export const TEAM_SPORTS: ReadonlySet<string> = new Set([
  'American football',
  'Australian rules football',
  'Gaelic games',
  'Rugby',
  'Ice hockey',
  'Field hockey',
  'Basketball',
  'Volleyball',
  'Handball',
  'Baseball',
  'Cricket',
  'Football (soccer)',
]);

/** Kinds of works and of places, for "What is it?" questions. */
export const WORKS: ReadonlyArray<readonly [string, RegExp]> = [
  [
    'A television series',
    /\b(?:television|TV) (?:\w+ ){0,2}(?:series|program|programme|show|sitcom|drama)\b/i,
  ],
  ['A film', /\bfilm$|\bfilm (?:by|directed)\b/i],
  ['An album', /\balbum\b/i],
  // "Single-species genus" and "single-seat fighter" are no records.
  ['A song', /\bsong\b|\bsingle$/i],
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

const list = (names: string) => names.split('|');

export const DIRECTORS = [
  'Steven Spielberg|Martin Scorsese|Christopher Nolan|Quentin Tarantino|Alfred Hitchcock|Stanley Kubrick|Ridley Scott|James Cameron|Tim Burton|David Fincher|Peter Jackson|Francis Ford Coppola|Clint Eastwood|Denis Villeneuve|Greta Gerwig|Wes Anderson|Spike Lee|Kathryn Bigelow|Ron Howard|Danny Boyle|Guillermo del Toro|Sofia Coppola|David Lynch|Michael Mann|Robert Zemeckis|Sam Raimi|M. Night Shyamalan|Steven Soderbergh|Guy Ritchie|The Coen brothers|Paul Thomas Anderson|Sylvester Stallone|Chris Columbus|Robert Rodriguez|Antoine Fuqua|Joel Schumacher|Zack Snyder|Eli Roth|Tyler Perry|Jason Reitman|Rob Zombie|Richard Linklater|J. J. Abrams|Judd Apatow|Todd Phillips|John Krasinski|Bryan Singer|Sydney Pollack|Sidney Lumet|Brian De Palma|Shawn Levy|Rob Reiner|Peter Farrelly|Oliver Stone|Barry Levinson|Nancy Meyers|Michael Bay|George Lucas|Mel Gibson|Mel Brooks|Woody Allen|John Carpenter|Wes Craven|Jordan Peele|Ryan Coogler|Taika Waititi|James Gunn|Jon Favreau|Joss Whedon|Darren Aronofsky|Gus Van Sant|Terry Gilliam|Edgar Wright|Sam Mendes|Tony Scott|John Hughes|Billy Wilder|Orson Welles|John Ford|Roland Emmerich|Gore Verbinski|Baz Luhrmann|Damien Chazelle|Jane Campion|Ari Aster|Robert Eggers|Yorgos Lanthimos|Alfonso Cuarón|Alejandro González Iñárritu|Matt Reeves|James Wan|Ang Lee',
  'S. S. Rajamouli|Sanjay Leela Bhansali|Satyajit Ray|Mani Ratnam|Rajkumar Hirani|Karan Johar|Anurag Kashyap|Siddharth Anand|Rohit Shetty|Imtiaz Ali|S. Shankar|Lokesh Kanagaraj|Prashanth Neel|Zoya Akhtar|Farah Khan|Yash Chopra|Ram Gopal Varma|Jeethu Joseph|Karthik Subbaraj|Kabir Khan|Priyadarshan|David Dhawan|Vishal Bhardwaj',
  'Akira Kurosawa|Yasujirō Ozu|Hayao Miyazaki|Hirokazu Kore-eda|Takeshi Kitano|Kenji Mizoguchi|Takashi Miike|Hideo Nakata|Isao Takahata|Makoto Shinkai|Mamoru Hosoda',
  'Bong Joon Ho|Park Chan-wook|Wong Kar-wai|Zhang Yimou|John Woo|Kim Jee-woon|Tsui Hark|Chen Kaige|Na Hong-jin|Yeon Sang-ho|Stephen Chow',
  'Federico Fellini|Ingmar Bergman|François Truffaut|Jean-Luc Godard|Luc Besson|Pedro Almodóvar|Sergio Leone|Lars von Trier|Michael Haneke|Roman Polanski|Werner Herzog|Fritz Lang|Michelangelo Antonioni|Andrei Tarkovsky|Jean-Pierre Jeunet|Bernardo Bertolucci|Wim Wenders|Dario Argento|Paul Verhoeven|Thomas Vinterberg',
].map(list);

const COMPOSERS = [
  'Hans Zimmer|John Williams|Ennio Morricone|Danny Elfman|James Horner|Howard Shore|Alan Silvestri|Jerry Goldsmith|Bernard Herrmann|Randy Newman|Alexandre Desplat|Thomas Newman|Ludwig Göransson|James Newton Howard|Vangelis|Michael Giacchino|John Barry|Carter Burwell|Elmer Bernstein|Trent Reznor|Ramin Djawadi|Brian Tyler|Harry Gregson-Williams|Marvin Hamlisch|Bill Conti|Mark Mothersbaugh|Quincy Jones|Philip Glass|Maurice Jarre|Henry Mancini|Hildur Guðnadóttir|John Carpenter|Jonny Greenwood',
  'A. R. Rahman|Ilaiyaraaja|Pritam|Anirudh Ravichander|G. V. Prakash Kumar|Thaman S|M. M. Keeravani|Devi Sri Prasad|Yuvan Shankar Raja|Santhosh Narayanan|Vishal–Shekhar|Jatin–Lalit|R. D. Burman|Harris Jayaraj|Anu Malik|Himesh Reshammiya',
].map(list);

export const PAINTERS = [
  'Leonardo da Vinci|Michelangelo|Raphael|Sandro Botticelli|Titian|Caravaggio|Giotto|Artemisia Gentileschi|Jan van Eyck|Hieronymus Bosch|Pieter Bruegel the Elder|Albrecht Dürer|Rembrandt|Johannes Vermeer|Peter Paul Rubens|Diego Velázquez|El Greco|Frans Hals|Hans Holbein the Younger|Giuseppe Arcimboldo|Nicolas Poussin|Carel Fabritius|Matthias Grünewald',
  'Vincent van Gogh|Claude Monet|Édouard Manet|Pierre-Auguste Renoir|Edgar Degas|Paul Cézanne|Paul Gauguin|Georges Seurat|Henri de Toulouse-Lautrec|Camille Pissarro|Gustav Klimt|Edvard Munch|James McNeill Whistler|John Singer Sargent|Berthe Morisot|Mary Cassatt|Henri Rousseau',
  'Francisco Goya|Jacques-Louis David|Eugène Delacroix|Théodore Géricault|Jean-Auguste-Dominique Ingres|J. M. W. Turner|John Constable|Caspar David Friedrich|Gustave Courbet|Jean-François Millet|John Everett Millais|Dante Gabriel Rossetti|William-Adolphe Bouguereau|Ilya Repin|Jean-Honoré Fragonard|Thomas Gainsborough|William Hogarth|John William Waterhouse|William Holman Hunt|Jean-Léon Gérôme|Alexandre Cabanel|Thomas Cole|Henry Fuseli|William Blake|John Martin',
  "Pablo Picasso|Salvador Dalí|Henri Matisse|René Magritte|Frida Kahlo|Diego Rivera|Jackson Pollock|Mark Rothko|Andy Warhol|Roy Lichtenstein|Jean-Michel Basquiat|Keith Haring|Edward Hopper|Norman Rockwell|Grant Wood|Andrew Wyeth|Georgia O'Keeffe|Piet Mondrian|Paul Klee|Wassily Kandinsky|Joan Miró|Marc Chagall|Francis Bacon|Lucian Freud|David Hockney|Willem de Kooning|Amedeo Modigliani|Egon Schiele|Marcel Duchamp",
].map(list);

export const WRITERS = [
  'William Shakespeare|Christopher Marlowe|Ben Jonson|John Webster|Oliver Goldsmith|Richard Brinsley Sheridan|William Congreve',
  'Homer|Virgil|Ovid|Sophocles|Euripides|Aristophanes|Aeschylus|Hesiod',
  'Miguel de Cervantes|Dante Alighieri|Giovanni Boccaccio|Geoffrey Chaucer|François Rabelais|John Milton|Voltaire',
  'Jane Austen|Charles Dickens|Charlotte Brontë|Emily Brontë|Thomas Hardy|George Eliot|Mary Shelley|Bram Stoker|Oscar Wilde|Walter Scott|Robert Louis Stevenson|H. G. Wells|Arthur Conan Doyle|Rudyard Kipling|Lewis Carroll|Joseph Conrad|E. M. Forster|Virginia Woolf|D. H. Lawrence|James Joyce|William Makepeace Thackeray|Daniel Defoe|Jonathan Swift|Henry James|Edith Wharton|Mark Twain|Herman Melville|Nathaniel Hawthorne|Jack London|Louisa May Alcott',
  'Ernest Hemingway|F. Scott Fitzgerald|John Steinbeck|William Faulkner|Kurt Vonnegut|Toni Morrison|Cormac McCarthy|Thomas Pynchon|Philip Roth|Bret Easton Ellis|J. D. Salinger|Harper Lee|Truman Capote|Jack Kerouac|William S. Burroughs|Vladimir Nabokov|Sylvia Plath|Joseph Heller|Ken Kesey|Don DeLillo|Chuck Palahniuk|Donna Tartt|Colson Whitehead|Larry McMurtry|Margaret Atwood|Kazuo Ishiguro|Ian McEwan|Salman Rushdie|Graham Greene|George Orwell|Aldous Huxley|Evelyn Waugh|William Golding|Anthony Burgess|Zadie Smith|Hilary Mantel|Sally Rooney',
  'Leo Tolstoy|Fyodor Dostoevsky|Franz Kafka|Albert Camus|Victor Hugo|Jules Verne|Alexandre Dumas|Gustave Flaubert|Émile Zola|Honoré de Balzac|Hermann Hesse|Thomas Mann|Gabriel García Márquez|Mikhail Bulgakov|Ivan Turgenev|Nikolai Gogol|Umberto Eco|Milan Kundera|Marcel Proust|Jean-Paul Sartre|Haruki Murakami|Paulo Coelho|Isabel Allende|José Saramago|Jorge Luis Borges|Günter Grass|Erich Maria Remarque',
  'J. R. R. Tolkien|George R. R. Martin|C. S. Lewis|Frank Herbert|Isaac Asimov|Arthur C. Clarke|Philip K. Dick|Ursula K. Le Guin|Ray Bradbury|Robert A. Heinlein|William Gibson|Neal Stephenson|Douglas Adams|Terry Pratchett|Neil Gaiman|Brandon Sanderson|Robert Jordan|Octavia Butler|Liu Cixin|Orson Scott Card|Dan Simmons|Andy Weir|Kim Stanley Robinson|Iain M. Banks|J. K. Rowling|Suzanne Collins|Stephenie Meyer|Rick Riordan|Philip Pullman|Roald Dahl',
  'Stephen King|Agatha Christie|John le Carré|Michael Crichton|John Grisham|Tom Clancy|Dan Brown|James Patterson|Lee Child|Ian Fleming|Anne Rice|Peter Straub|Clive Barker|Dean Koontz|Raymond Chandler|Dashiell Hammett|Patricia Highsmith|Gillian Flynn|Thomas Harris|Stieg Larsson|Ken Follett|Frederick Forsyth|Harlan Coben|Michael Connelly|Richard Osman|Paula Hawkins|Daphne du Maurier|Shirley Jackson|Ira Levin|Robert Ludlum|Freida McFadden',
].map(list);

const ARTISTS = [
  'The Beatles|The Rolling Stones|Bob Dylan|David Bowie|Pink Floyd|Led Zeppelin|Queen|The Who|The Beach Boys|The Kinks|The Doors|Fleetwood Mac|Elton John|Eagles|Creedence Clearwater Revival|Neil Young|Bruce Springsteen|Simon & Garfunkel|ABBA|Bee Gees|Paul McCartney|John Lennon|George Harrison|Genesis|Deep Purple|Black Sabbath|Rod Stewart|Eric Clapton|Billy Joel|Van Morrison|Santana|Steely Dan|Joni Mitchell|The Velvet Underground|Blondie|Roxy Music|Electric Light Orchestra|Leonard Cohen|Cat Stevens',
  'Elvis Presley|Frank Sinatra|Nat King Cole|Ella Fitzgerald|Louis Armstrong|Bing Crosby|Tony Bennett|Dean Martin|Chuck Berry|Little Richard|Jerry Lee Lewis|Buddy Holly|Ray Charles|Sam Cooke|Roy Orbison|Andy Williams|Bobby Darin|Fats Domino|Billie Holiday|Nina Simone|The Everly Brothers',
  'Michael Jackson|Prince|Madonna|Whitney Houston|Stevie Wonder|Janet Jackson|Tina Turner|Lionel Richie|George Michael|Cyndi Lauper|Diana Ross|Marvin Gaye|Aretha Franklin|Phil Collins|Cher|Duran Duran|Celine Dion|Mariah Carey|Donna Summer|Chaka Khan|Eurythmics|Kate Bush|Pet Shop Boys|Wham!|Rick Astley|Olivia Newton-John|Bonnie Tyler|Kylie Minogue|Paula Abdul|Michael Bolton',
  'Taylor Swift|Beyoncé|Rihanna|Lady Gaga|Ariana Grande|Billie Eilish|Katy Perry|Adele|Dua Lipa|Olivia Rodrigo|Sabrina Carpenter|Miley Cyrus|Ed Sheeran|Justin Bieber|Bruno Mars|The Weeknd|Harry Styles|Selena Gomez|Lana Del Rey|Britney Spears|Charli XCX|Coldplay|Lorde|Halsey|Justin Timberlake|Shakira|Jennifer Lopez|Christina Aguilera|Chappell Roan|Avril Lavigne|Kelly Clarkson|Sia|Maroon 5|One Direction|Shawn Mendes|Sam Smith|SZA|Demi Lovato|Kesha|Pink|Gwen Stefani|Alicia Keys|Usher|Amy Winehouse|Tate McRae|Camila Cabello|OneRepublic|Imagine Dragons|Bad Bunny|Rosalía',
  'Kanye West|Drake|Kendrick Lamar|Jay-Z|Eminem|Nicki Minaj|Travis Scott|Tupac Shakur|The Notorious B.I.G.|Snoop Dogg|50 Cent|Lil Wayne|J. Cole|Cardi B|Post Malone|Tyler, the Creator|Nas|Dr. Dre|Megan Thee Stallion|Future|ASAP Rocky|Mac Miller|Doja Cat|Childish Gambino|Juice Wrld|XXXTentacion|Outkast|Public Enemy|Wu-Tang Clan|Beastie Boys|N.W.A|A Tribe Called Quest|Missy Elliott|Lil Nas X|Playboi Carti|Frank Ocean|21 Savage|Macklemore',
  "Metallica|Nirvana|Radiohead|AC/DC|Guns N' Roses|U2|Red Hot Chili Peppers|Green Day|Foo Fighters|Pearl Jam|Linkin Park|Oasis|Iron Maiden|Arctic Monkeys|Blink-182|The Cure|Depeche Mode|R.E.M.|Soundgarden|Weezer|The Smashing Pumpkins|Blur|Gorillaz|My Chemical Romance|Korn|Slipknot|Tool|Muse|The Smiths|Talking Heads|The Clash|The Strokes|Megadeth|Van Halen|Aerosmith|Kiss|Bon Jovi|Def Leppard|Mötley Crüe|Judas Priest|Ozzy Osbourne|Rage Against the Machine|System of a Down|Alice in Chains|Nine Inch Nails|Marilyn Manson|The White Stripes|The Killers|Fall Out Boy|Paramore|Evanescence|Pixies|Sonic Youth|Joy Division|New Order|The Police|The Cranberries|Limp Bizkit|Motörhead|Slayer|Pantera",
  'Dolly Parton|Johnny Cash|Willie Nelson|Glen Campbell|Garth Brooks|Shania Twain|Carrie Underwood|Kenny Rogers|Luke Combs|Morgan Wallen|Zach Bryan|Kacey Musgraves|Chris Stapleton|Tim McGraw|Hank Williams|Patsy Cline|Loretta Lynn|Blake Shelton|Miranda Lambert|John Denver|Merle Haggard|Reba McEntire|Lainey Wilson|Jelly Roll',
  "BTS|Blackpink|Twice|Stray Kids|Seventeen|Exo|NewJeans|Aespa|Itzy|Red Velvet|Ive|Le Sserafim|Enhypen|BigBang|Girls' Generation|Psy|TXT|Ateez|Illit|Shinee",
].map(list);

const CREATORS = [
  'David E. Kelley|Ryan Murphy|Chuck Lorre|Taylor Sheridan|Dick Wolf|Shonda Rhimes|Aaron Sorkin|Vince Gilligan|Matt Groening|Seth MacFarlane|Joss Whedon|J. J. Abrams|Tina Fey|Mike Judge|Greg Daniels|Larry David|Norman Lear|Michael Schur|Bill Lawrence|Damon Lindelof|David Simon|Alan Ball|Darren Star|Amy Sherman-Palladino|James L. Brooks|Dan Fogelman|Mindy Kaling|Greg Berlanti|Stephen J. Cannell|Glen A. Larson|Steven Bochco|Aaron Spelling|Tyler Perry|Dan Schneider|David Chase|Matthew Weiner|Noah Hawley|Mike Flanagan|Sam Esmail|Lena Dunham|Donald Glover|Trey Parker|Gene Roddenberry|Rod Serling|David Lynch|Chris Carter|Stephen Hillenburg|Nic Pizzolatto|Mike White|Sam Levinson|Jesse Armstrong',
  'Steven Knight|Ricky Gervais|Russell T Davies|Steven Moffat|Charlie Brooker|Phoebe Waller-Bridge|Sharon Horgan|Armando Iannucci|Sally Wainwright|Richard Curtis|Rowan Atkinson|Graham Linehan|Mark Gatiss|Jed Mercurio|Julian Fellowes|Anthony Horowitz|Michaela Coel|Stephen Merchant|Simon Pegg|Chris Chibnall|David Croft|Jimmy Perry|Gerry Anderson|Terry Nation|Peter Kay|Matt Lucas',
].map(list);

/** Famous film and series actors, by sex, time and film world, so that none stands out. */
export const ACTORS: readonly (readonly string[])[] = [
  "Meryl Streep|Julia Roberts|Sandra Bullock|Nicole Kidman|Cate Blanchett|Kate Winslet|Charlize Theron|Angelina Jolie|Scarlett Johansson|Natalie Portman|Jennifer Lawrence|Emma Stone|Anne Hathaway|Amy Adams|Reese Witherspoon|Gwyneth Paltrow|Jennifer Aniston|Jennifer Garner|Cameron Diaz|Drew Barrymore|Halle Berry|Viola Davis|Octavia Spencer|Helen Mirren|Judi Dench|Maggie Smith|Emma Thompson|Helena Bonham Carter|Keira Knightley|Emily Blunt|Rachel Weisz|Rachel McAdams|Michelle Williams|Michelle Pfeiffer|Michelle Yeoh|Sigourney Weaver|Jodie Foster|Glenn Close|Diane Keaton|Susan Sarandon|Sally Field|Goldie Hawn|Meg Ryan|Demi Moore|Winona Ryder|Uma Thurman|Kirsten Dunst|Mila Kunis|Megan Fox|Margot Robbie|Saoirse Ronan|Florence Pugh|Zendaya|Anya Taylor-Joy|Ana de Armas|Sydney Sweeney|Elle Fanning|Dakota Fanning|Dakota Johnson|Kristen Stewart|Shailene Woodley|Emma Watson|Emma Roberts|Jessica Chastain|Jessica Alba|Jessica Biel|Marisa Tomei|Penélope Cruz|Salma Hayek|Catherine Zeta-Jones|Kate Beckinsale|Kate Hudson|Milla Jovovich|Brie Larson|Tessa Thompson|Zoë Kravitz|Blake Lively|Amanda Seyfried|Alison Brie|Kristen Wiig|Melissa McCarthy|Tina Fey|Kathy Bates|Jamie Lee Curtis|Jane Fonda|Faye Dunaway|Mia Farrow|Sissy Spacek|Toni Collette|Naomi Watts|Claire Danes|Elisabeth Moss|Jenna Ortega|Hailee Steinfeld|Gal Gadot|Olivia Colman|Carey Mulligan|Rosamund Pike|Lupita Nyong'o|Taraji P. Henson|Queen Latifah|Whoopi Goldberg|Frances McDormand|Laura Dern|Holly Hunter|Julianne Moore|Hilary Swank|Renée Zellweger|Ashley Judd|Sarah Michelle Gellar|Courteney Cox|Neve Campbell|Lauren Graham|Christina Ricci|Eva Green|Margaret Qualley|Millie Bobby Brown|Emilia Clarke",
  'Tom Hanks|Tom Cruise|Brad Pitt|Leonardo DiCaprio|Matt Damon|Ben Affleck|George Clooney|Johnny Depp|Robert De Niro|Al Pacino|Jack Nicholson|Dustin Hoffman|Harrison Ford|Denzel Washington|Morgan Freeman|Samuel L. Jackson|Will Smith|Jamie Foxx|Idris Elba|Keanu Reeves|Nicolas Cage|Bruce Willis|Arnold Schwarzenegger|Sylvester Stallone|Mel Gibson|Russell Crowe|Hugh Jackman|Christian Bale|Robert Downey Jr.|Chris Evans|Chris Hemsworth|Chris Pratt|Chris Pine|Mark Ruffalo|Mark Wahlberg|Ryan Gosling|Ryan Reynolds|Jake Gyllenhaal|Joaquin Phoenix|Matthew McConaughey|Woody Harrelson|Edward Norton|Sean Penn|Kevin Costner|Kevin Bacon|Kevin Hart|Robin Williams|Jim Carrey|Adam Sandler|Ben Stiller|Owen Wilson|Vince Vaughn|Will Ferrell|Steve Carell|Seth Rogen|Jonah Hill|Jack Black|Bill Murray|Eddie Murphy|Steve Martin|Dan Aykroyd|John Travolta|Kurt Russell|Michael Douglas|Michael Keaton|Michael Caine|Michael Fassbender|Sean Connery|Pierce Brosnan|Daniel Craig|Roger Moore|Timothy Dalton|Anthony Hopkins|Ian McKellen|Patrick Stewart|Gary Oldman|Ralph Fiennes|Liam Neeson|Colin Firth|Colin Farrell|Hugh Grant|Jude Law|Ewan McGregor|Benedict Cumberbatch|Tom Hardy|Tom Hiddleston|Tom Holland|Andrew Garfield|Tobey Maguire|Daniel Radcliffe|Robert Pattinson|Eddie Redmayne|Cillian Murphy|Daniel Day-Lewis|Orlando Bloom|Viggo Mortensen|Willem Dafoe|John Malkovich|Jeff Bridges|Jeff Goldblum|Tommy Lee Jones|Clint Eastwood|Robert Redford|Gene Hackman|Timothée Chalamet|Austin Butler|Adam Driver|Oscar Isaac|Pedro Pascal|Glen Powell|Channing Tatum|Zac Efron|Vin Diesel|Dwayne Johnson|Jason Statham|Jason Momoa|Jason Bateman|John Cena|Paul Rudd|Paul Giamatti|Ethan Hawke|Josh Brolin|Josh Hutcherson|Forest Whitaker|Mahershala Ali|Michael B. Jordan|Chadwick Boseman|Bryan Cranston|Jon Hamm|Hugh Laurie|James Spader|Kiefer Sutherland|Donald Sutherland|Stanley Tucci|Sam Neill|Ben Kingsley|Jeremy Irons|Alan Rickman|Macaulay Culkin|Elijah Wood|Patrick Swayze',
  'Deepika Padukone|Alia Bhatt|Priyanka Chopra|Katrina Kaif|Kareena Kapoor|Kajol|Aishwarya Rai|Anushka Sharma|Madhuri Dixit|Sridevi|Rani Mukerji|Preity Zinta|Kangana Ranaut|Vidya Balan|Shraddha Kapoor|Kriti Sanon|Kiara Advani|Rashmika Mandanna|Samantha Ruth Prabhu|Nayanthara|Tamannaah Bhatia|Pooja Hegde|Anushka Shetty|Trisha Krishnan|Taapsee Pannu|Huma Qureshi|Janhvi Kapoor|Sai Pallavi|Parvathy Thiruvothu|Mamitha Baiju',
  'Shah Rukh Khan|Salman Khan|Aamir Khan|Saif Ali Khan|Amitabh Bachchan|Abhishek Bachchan|Akshay Kumar|Ajay Devgn|Hrithik Roshan|Ranbir Kapoor|Ranveer Singh|Shahid Kapoor|Anil Kapoor|Varun Dhawan|Sanjay Dutt|Sunny Deol|Bobby Deol|John Abraham|Vicky Kaushal|Kartik Aaryan|Ayushmann Khurrana|Rajkummar Rao|Irrfan Khan|Manoj Bajpayee|Nawazuddin Siddiqui|Pankaj Tripathi|Rajinikanth|Kamal Haasan|Suriya|Vikram|Dhanush|Ajith Kumar|Vijay Sethupathi|Prabhas|Ram Charan|N. T. Rama Rao Jr.|Allu Arjun|Mahesh Babu|Pawan Kalyan|Chiranjeevi|Ravi Teja|Nani|Yash|Mohanlal|Mammootty|Dulquer Salmaan|Fahadh Faasil|Nivin Pauly|Prithviraj Sukumaran|Tovino Thomas',
  'Audrey Hepburn|Marilyn Monroe|Grace Kelly|Elizabeth Taylor|Katharine Hepburn|Ingrid Bergman|Bette Davis|Joan Crawford|Lauren Bacall|Vivien Leigh|Judy Garland|Sophia Loren|Rita Hayworth|Doris Day|Natalie Wood|Ginger Rogers|Greta Garbo|Deborah Kerr|Shirley MacLaine|Janet Leigh',
  "Marlon Brando|Humphrey Bogart|Cary Grant|James Stewart|John Wayne|Steve McQueen|Charlton Heston|Paul Newman|Kirk Douglas|Burt Lancaster|Gregory Peck|Clark Gable|Henry Fonda|Spencer Tracy|Laurence Olivier|Alec Guinness|Peter O'Toole|Yul Brynner|Peter Sellers|James Dean|Gene Kelly|Fred Astaire|Tony Curtis|Jack Lemmon|Gary Cooper|Errol Flynn|Rock Hudson|William Holden",
].map(list);

const TEAMS = [
  'Atlanta Hawks|Boston Celtics|Brooklyn Nets|Charlotte Hornets|Chicago Bulls|Cleveland Cavaliers|Dallas Mavericks|Denver Nuggets|Detroit Pistons|Golden State Warriors|Houston Rockets|Indiana Pacers|Los Angeles Clippers|Los Angeles Lakers|Memphis Grizzlies|Miami Heat|Milwaukee Bucks|Minnesota Timberwolves|New Orleans Pelicans|New York Knicks|Oklahoma City Thunder|Orlando Magic|Philadelphia 76ers|Phoenix Suns|Portland Trail Blazers|Sacramento Kings|San Antonio Spurs|Toronto Raptors|Utah Jazz|Washington Wizards',
  'Arizona Cardinals|Atlanta Falcons|Baltimore Ravens|Buffalo Bills|Carolina Panthers|Chicago Bears|Cincinnati Bengals|Cleveland Browns|Dallas Cowboys|Denver Broncos|Detroit Lions|Green Bay Packers|Houston Texans|Indianapolis Colts|Jacksonville Jaguars|Kansas City Chiefs|Las Vegas Raiders|Los Angeles Chargers|Los Angeles Rams|Miami Dolphins|Minnesota Vikings|New England Patriots|New Orleans Saints|New York Giants|New York Jets|Philadelphia Eagles|Pittsburgh Steelers|San Francisco 49ers|Seattle Seahawks|Tampa Bay Buccaneers|Tennessee Titans|Washington Commanders',
  'Arizona Diamondbacks|Atlanta Braves|Baltimore Orioles|Boston Red Sox|Chicago Cubs|Chicago White Sox|Cincinnati Reds|Cleveland Guardians|Colorado Rockies|Detroit Tigers|Houston Astros|Kansas City Royals|Los Angeles Angels|Los Angeles Dodgers|Miami Marlins|Milwaukee Brewers|Minnesota Twins|New York Mets|New York Yankees|Philadelphia Phillies|Pittsburgh Pirates|San Diego Padres|San Francisco Giants|Seattle Mariners|St. Louis Cardinals|Tampa Bay Rays|Texas Rangers|Toronto Blue Jays|Washington Nationals',
  'Boston Bruins|Buffalo Sabres|Calgary Flames|Carolina Hurricanes|Chicago Blackhawks|Colorado Avalanche|Dallas Stars|Detroit Red Wings|Edmonton Oilers|Florida Panthers|Los Angeles Kings|Minnesota Wild|Montreal Canadiens|Nashville Predators|New Jersey Devils|New York Islanders|New York Rangers|Ottawa Senators|Philadelphia Flyers|Pittsburgh Penguins|San Jose Sharks|Seattle Kraken|St. Louis Blues|Tampa Bay Lightning|Toronto Maple Leafs|Vancouver Canucks|Vegas Golden Knights|Washington Capitals',
].map(list);

const BANDS = [
  'The Beatles|The Rolling Stones|Pink Floyd|Led Zeppelin|Queen|The Who|The Beach Boys|The Kinks|The Doors|Fleetwood Mac|Eagles|Creedence Clearwater Revival|Genesis|Deep Purple|Black Sabbath|The Velvet Underground|King Crimson|The Yardbirds|The Byrds|Jethro Tull|Lynyrd Skynyrd|Steely Dan|ABBA|Bee Gees|The Monkees|The Animals|The Hollies|Aerosmith|Kiss|ZZ Top|The Clash|Sex Pistols|Ramones|Blondie|Talking Heads',
  "Metallica|Nirvana|Radiohead|AC/DC|Guns N' Roses|U2|Red Hot Chili Peppers|Green Day|Foo Fighters|Pearl Jam|Linkin Park|Oasis|Iron Maiden|Arctic Monkeys|Blink-182|The Cure|Depeche Mode|R.E.M.|Soundgarden|Weezer|The Smashing Pumpkins|Blur|My Chemical Romance|Korn|Slipknot|The Smiths|Megadeth|Van Halen|Bon Jovi|Def Leppard|Mötley Crüe|Judas Priest|Rage Against the Machine|System of a Down|Alice in Chains|Nine Inch Nails|Coldplay|The Killers|Fall Out Boy|Paramore|Pixies|Sonic Youth|The Police|The Cranberries|Motörhead|Slayer|Pantera|Duran Duran",
  "Spice Girls|Destiny's Child|NSYNC|Backstreet Boys|One Direction|Take That|Girls Aloud|Fifth Harmony|Little Mix|Westlife|Boyzone|The Pussycat Dolls|TLC|New Kids on the Block|Jonas Brothers|Sugababes|Boyz II Men|New Edition|The Supremes|The Jackson 5",
  'Wu-Tang Clan|N.W.A|Outkast|Public Enemy|Beastie Boys|A Tribe Called Quest|Run-DMC|Cypress Hill|De La Soul|Fugees|Migos|Salt-N-Pepa|D12|Bone Thugs-n-Harmony|Odd Future|ASAP Mob|The Black Eyed Peas|The Roots',
  "BTS|Blackpink|Twice|Stray Kids|Seventeen|Exo|NewJeans|Aespa|Itzy|Red Velvet|Ive|Le Sserafim|Enhypen|BigBang|Girls' Generation|Ateez|Illit|Shinee|Super Junior|2NE1|Mamamoo|Wanna One",
].map(list);

/**
 * Facts that Wikipedia states in a category name ("Films directed by Christopher Nolan"). The
 * bracketed part of `category` is the answer; `wrong` is the same kind of thing, famous enough
 * to be believed. The article's own names are left out of it when a question is made.
 */
export interface CategoryFact {
  kind: string;
  category: RegExp;
  about: 'person' | 'thing';
  /** `{name}` is the article. */
  prompt: string;
  wrong: readonly string[];
  /** Smaller sets to stay in: among Hollywood names, Kurosawa is the director of any samurai film. */
  groups?: readonly (readonly string[])[];
  /** The category also lists lesser links (a cover of a song): the text must name the answer too. */
  named?: true;
  /** There can be several right answers, so the whole list of categories is needed. */
  many?: true;
}

export const CATEGORY_FACTS: readonly CategoryFact[] = [
  {
    kind: 'team',
    many: true,
    category: /^(.+) players$/,
    about: 'person',
    prompt: 'Which of these teams has {name} played for?',
    wrong: TEAMS.flat(),
    groups: TEAMS,
  },
  {
    kind: 'band',
    many: true,
    category: /^(.+) members$/,
    about: 'person',
    prompt: 'Which of these groups was {name} a member of?',
    wrong: BANDS.flat(),
    groups: BANDS,
  },
  {
    kind: 'painter',
    named: true,
    category: /^Paintings by (.+?)(?: in .+)?$/,
    about: 'thing',
    prompt: 'Who painted {name}?',
    wrong: PAINTERS.flat(),
    groups: PAINTERS,
  },
  {
    kind: 'writer',
    named: true,
    category: /^(?:\w+ )?(?:[Nn]ovels|[Nn]ovellas|[Ss]hort stories) by (.+)$/,
    about: 'thing',
    prompt: 'Who wrote {name}?',
    wrong: WRITERS.flat(),
    groups: WRITERS,
  },
  {
    kind: 'artist',
    many: true,
    named: true,
    category: /^(.+) (?:songs|albums)$/,
    about: 'thing',
    prompt: 'Who recorded {name}?',
    wrong: ARTISTS.flat(),
    groups: ARTISTS,
  },
  {
    kind: 'creator',
    category: /^(?:\w+ )?[Tt]elevision (?:series|shows) created by (.+)$/,
    about: 'thing',
    prompt: 'Who created {name}?',
    wrong: CREATORS.flat(),
    groups: CREATORS,
  },
  {
    kind: 'publisher',
    many: true,
    named: true,
    category: /^(.+?)(?: video)? games$/,
    about: 'thing',
    prompt: 'Which company is behind {name}?',
    wrong: list(
      'Nintendo|Sony Interactive Entertainment|Microsoft|Electronic Arts|Activision|Ubisoft|Sega|Square Enix|Capcom|Konami|Bandai Namco|Bethesda Softworks|Blizzard Entertainment|Rockstar Games|Valve Corporation|Epic Games|Atari|THQ|Eidos Interactive|Sierra Entertainment|Koei Tecmo|Devolver Digital|Paradox Interactive|Telltale Games',
    ),
  },
  {
    kind: 'director',
    category: /^(?:\w+ )?[Ff]ilms directed by (.+)$/,
    about: 'thing',
    prompt: 'Who directed {name}?',
    wrong: DIRECTORS.flat(),
    groups: DIRECTORS,
  },
  {
    kind: 'composer',
    category: /^Films scored by (.+)$/,
    about: 'thing',
    prompt: 'Who wrote the music for {name}?',
    wrong: COMPOSERS.flat(),
    groups: COMPOSERS,
  },
  {
    kind: 'author',
    category: /^(?:.+ )?based on (?:works|novels|short stories|books) by (.+)$/,
    about: 'thing',
    prompt: 'Whose writing is {name} based on?',
    wrong: list(
      'Stephen King|Jane Austen|Charles Dickens|Agatha Christie|Philip K. Dick|H. G. Wells|Jules Verne|Ernest Hemingway|Roald Dahl|Arthur Conan Doyle|Edgar Allan Poe|Leo Tolstoy|William Shakespeare|Ian Fleming|Michael Crichton|John Grisham|Victor Hugo|Mark Twain',
    ),
  },
  {
    kind: 'network',
    category: /^((?!.*language).+) original programming$/,
    about: 'thing',
    prompt: 'Which channel or service first showed {name}?',
    wrong: list(
      'HBO|Netflix|BBC One|BBC Two|ITV|Channel 4|NBC|ABC|CBS|Fox|AMC|FX|Showtime|Hulu|Disney+|Amazon Prime Video|Apple TV+|Comedy Central|Cartoon Network|Nickelodeon',
    ),
  },
  {
    kind: 'label',
    many: true,
    category: /^(.+ Records) (?:artists|albums|singles|soundtracks|EPs)$/,
    about: 'thing',
    prompt: 'Which record label released {name}?',
    wrong: list(
      'Atlantic Records|Columbia Records|Capitol Records|Island Records|Motown Records|Def Jam Recordings|Interscope Records|Epic Records|Virgin Records|Sub Pop Records|Decca Records|Geffen Records|Mercury Records|Elektra Records|Arista Records|Sun Records',
    ),
  },
  {
    kind: 'study',
    many: true,
    category:
      /^(?:Alumni of (?:the )?((?:University|[^,]+(?:University|College)).*)|((?:University|[^,]+(?:University|College)).*) alumni)$/,
    about: 'person',
    prompt: 'Where did {name} study?',
    wrong: list(
      'Harvard University|Yale University|Princeton University|Stanford University|Columbia University|University of Oxford|University of Cambridge|University of Edinburgh|University of Chicago|University of Michigan|University of California, Berkeley|New York University|Northwestern University|Cornell University|Brown University|Duke University|University of Toronto|McGill University|University of Sydney|Trinity College Dublin|University of Manchester|University of Texas at Austin|Boston University|University of Tokyo|Heidelberg University|University of Vienna',
    ),
  },
  {
    kind: 'club',
    many: true,
    category:
      /^((?:AFC|AS|FC|AC|SS|RC|SV) .+|(?:.+ )?(?:F\.C\.|FC|C\.F\.|CF|A\.F\.C\.|SC|SFC|United|Inter Milan|AC Milan).*) players$/,
    about: 'person',
    prompt: 'Which of these clubs has {name} played for?',
    wrong: list(
      'Manchester United F.C.|Liverpool F.C.|Arsenal F.C.|Chelsea F.C.|Everton F.C.|Real Madrid CF|FC Barcelona|Atlético Madrid|FC Bayern Munich|Borussia Dortmund|Juventus FC|AC Milan|Inter Milan|AS Roma|AFC Ajax|FC Porto|S.L. Benfica|Celtic F.C.|Paris Saint-Germain FC|Olympique de Marseille|Newcastle United F.C.|Tottenham Hotspur F.C.|Leeds United F.C.|Aston Villa F.C.',
    ),
  },
  {
    kind: 'nobel',
    many: true,
    category:
      /^Nobel laureates in (Physics|Chemistry|Literature|Physiology or Medicine|Economics)$/,
    about: 'person',
    prompt: 'For which of these did {name} win a Nobel Prize?',
    wrong: list('Physics|Chemistry|Literature|Physiology or Medicine|Economics|Peace'),
  },
  {
    kind: 'planet',
    category: /^Moons of (Mars|Jupiter|Saturn|Uranus|Neptune|Pluto)$/,
    about: 'thing',
    prompt: 'Which world does {name} orbit?',
    wrong: list('Mars|Jupiter|Saturn|Uranus|Neptune|Pluto'),
  },
  {
    kind: 'stars',
    category: /^(\p{Lu}[\p{L} ]+) \(constellation\)$/u,
    about: 'thing',
    prompt: 'In which constellation would you find {name}?',
    wrong: list(
      'Orion|Cassiopeia|Andromeda|Ursa Major|Cygnus|Lyra|Scorpius|Leo|Virgo|Pegasus|Perseus|Taurus|Gemini|Aquila|Centaurus|Draco|Hydra|Sagittarius',
    ),
  },
  {
    kind: 'myth',
    category:
      /^(Greek|Roman|Norse|Egyptian|Hindu|Celtic|Irish|Mesopotamian|Aztec|Maya|Inca|Slavic|Chinese|Japanese|Phoenician|Etruscan|Hawaiian|Māori) (?:\w+ )?(?:gods|goddesses|deities|legendary creatures|mythology|deity)$/,
    about: 'thing',
    prompt: 'Which mythology does {name} come from?',
    wrong: list(
      'Greek|Roman|Norse|Egyptian|Hindu|Celtic|Mesopotamian|Aztec|Maya|Inca|Slavic|Chinese|Japanese',
    ),
  },
  {
    kind: 'instrument',
    category: /^(?:.* )?(string|percussion|brass|woodwind|keyboard) instruments(?: by .*)?$/i,
    about: 'thing',
    prompt: 'What kind of instrument is {name}?',
    wrong: list('String|Percussion|Brass|Woodwind|Keyboard'),
  },
];

/** Categories that end in a place: which question it answers. */
export const CATEGORY_PLACES: ReadonlyArray<{
  kind: string;
  category: RegExp;
  about: 'person' | 'thing';
  prompt: string;
}> = [
  {
    kind: 'setting',
    category:
      /^(?:.+ )?(?:films|Films|shows|series|Novels|novels|Plays|Musicals|Operas|games|Works|Fiction) set in (?:the )?(.+)$/,
    about: 'thing',
    prompt: 'Where does the story of {name} take place?',
  },
  {
    kind: 'filming',
    category: /^(?:Films|Television shows|Television series) (?:shot|filmed) in (?:the )?(.+)$/,
    about: 'thing',
    prompt: 'Where was {name} filmed?',
  },
  {
    kind: 'hometown',
    category:
      /^(?:People|Actors|Actresses|Musicians|Singers|Writers|Politicians|Male actors|Sportspeople) from (?:the )?(.+)$/,
    about: 'person',
    prompt: 'Where is {name} from?',
  },
];

/** Categories that start with a nationality and say what kind of food it is. */
export const FOODS =
  /^(\p{Lu}[\p{L} ]+?) (?:cuisine|dishes|desserts|cheeses|breads|sauces|soups|stews|drinks|cakes|pastries|sausages|snack foods|confectionery|inventions)$/u;

/** Cities by part of the world: Delhi and Rome make no contest beside an American's Chicago. */
export const CITY_GROUPS: ReadonlyArray<readonly string[]> = [
  'New York City|Los Angeles|Chicago|San Francisco|Boston|Philadelphia|Miami|Seattle|New Orleans|Las Vegas|Washington, D.C.|Detroit|Houston|Atlanta|Dallas',
  'Toronto|Montreal|Vancouver|Ottawa|Calgary',
  'London|Edinburgh|Glasgow|Manchester|Liverpool|Birmingham|Dublin|Belfast|Cardiff',
  'Paris|Marseille|Lyon|Bordeaux|Toulouse',
  'Rome|Milan|Naples|Venice|Turin|Florence',
  'Madrid|Barcelona|Seville|Bilbao|Lisbon|Porto',
  'Berlin|Munich|Hamburg|Vienna|Cologne|Zürich',
  'Amsterdam|Rotterdam|Brussels|Antwerp',
  'Stockholm|Copenhagen|Oslo|Helsinki|Gothenburg',
  'Prague|Budapest|Warsaw|Bucharest|Belgrade',
  'Moscow|Saint Petersburg|Kyiv|Minsk|Odesa',
  'Istanbul|Ankara|Athens|Thessaloniki|Cairo|Beirut',
  'Tokyo|Osaka|Kyoto|Yokohama|Nagoya',
  'Mumbai|Delhi|Kolkata|Chennai|Hyderabad',
  'Shanghai|Beijing|Hong Kong|Guangzhou|Taipei',
  'Sydney|Melbourne|Brisbane|Perth|Adelaide',
].map(list);

/**
 * Wikipedia's descriptions of well-known subjects by field: believable wrong answers for a
 * subject of that field, where three random articles would be a film, a village and a beetle.
 * The first field whose words fit wins. `name: description`, so a card never gets its own.
 */
const KINDRED_LINES: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\bplanets?\b.*\bsun\b/i,
    'Mercury: First planet from the Sun|Venus: Second planet from the Sun|Earth: Third planet from the Sun|Mars: Fourth planet from the Sun|Jupiter: Fifth planet from the Sun|Saturn: Sixth planet from the Sun|Uranus: Seventh planet from the Sun|Neptune: Eighth planet from the Sun',
  ],
  [
    /\b(?:organs?|anatomy|human body|muscles?|nervous system)\b/i,
    'Liver: Organ that makes bile and stores sugar|Kidney: Organ that filters the blood|Lung: Organ that takes in oxygen|Pancreas: Gland that makes insulin|Spleen: Organ that recycles old red blood cells|Stomach: Organ that starts to break down food|Brain: Organ central to the nervous system|Heart: Organ that pumps blood',
  ],
  [
    /\b(?:disease|disorder|syndrome|medical|medicine|medication|vaccine|pandemic|infection|bacteria)\b/i,
    'Aspirin: Medicine against pain and fever|Insulin: Hormone that lowers blood sugar|Malaria: Disease carried by mosquitoes|Anesthesia: Temporary loss of sensation for surgery|Scurvy: Illness caused by a lack of vitamin C|Tuberculosis: Lung disease caused by bacteria|Chemotherapy: Treatment of cancer with drugs|Smallpox: Virus wiped out by vaccination',
  ],
  [
    /\b(?:gene|genes|genetics?|heritable|cells?|biological|biology|dna|organisms?|evolution|proteins?)\b/i,
    'RNA: Molecule that carries copies of genes|Mitosis: Division of one cell into two|Enzyme: Protein that speeds up a chemical reaction|Virus: Infectious agent that needs a living cell|Fermentation: Process by which yeast turns sugar into alcohol|Osmosis: Movement of water through a membrane|Symbiosis: Close bond between two different species|Chromosome: Package of DNA in the nucleus',
  ],
  [
    /\b(?:astronom\w+|galax\w+|cosmos|cosmolog\w+|solar system|orbiting|star|space telescope)\b/i,
    'Comet: Icy body that grows a tail near the Sun|Supernova: Explosion of a dying star|Pluto: Dwarf planet beyond Neptune|Andromeda: Nearest large galaxy to our own|Neutron star: Collapsed core of a massive star|Asteroid belt: Ring of rocks between Mars and Jupiter|Nebula: Cloud of gas and dust between stars|Solar eclipse: Passage of the Moon in front of the Sun',
  ],
  [
    /\b(?:earth's|crust|lithosphere|storm|weather|rotating column|water waves|sea level|glacier|body of ice|rainfall|precipitation|corals|climate|atmospheric)\b/i,
    'Geyser: Hot spring that throws water into the air|Avalanche: Rapid flow of snow down a slope|Monsoon: Seasonal wind that brings heavy rain|Landslide: Sudden fall of rock and soil|El Niño: Periodic warming of the Pacific Ocean|Fjord: Sea inlet carved by ice|Tornado: Violently rotating column of air|Lightning: Electric discharge between clouds and ground|Earthquake: Sudden movement of the ground|Hail: Balls of ice that fall from storm clouds',
  ],
  [
    /\b(?:physics|physical (?:theory|properties)|gravitation|spacetime|relativity|energy|masses|charged particles|subatomic|chemical|conductivity|light via|electrical power)\b/i,
    'Friction: Force that slows surfaces sliding together|Entropy: Measure of disorder in a system|Magnetism: Pull between certain metals|Photon: Particle of light|Radioactivity: Decay of unstable atomic nuclei|Superconductivity: Loss of all electrical resistance in the cold|Inertia: Resistance of an object to a change in motion|Nuclear fusion: Joining of light atomic nuclei|Neutron: Particle without electric charge',
  ],
  [
    /\b(?:computer|computing|software|algorithm|internet|online|electronic means|digital|cryptocurrency|artificial intelligence|intelligence in machines|operating system|smartphones?|mobile device|machine learning)\b/i,
    'Wi-Fi: Wireless local network technology|Bluetooth: Short-range wireless link between devices|Linux: Family of free operating systems|Cloud computing: Computers rented over a network|Encryption: Turning a message into a secret code|Python: General-purpose programming language|Computer virus: Program that copies itself to spread|Database: Organized collection of data|Search engine: System that finds web pages|Firewall: Barrier that filters network traffic',
  ],
  [
    /\b(?:music|musical) genre\b|\bgenre of (?:popular )?music\b/i,
    'Reggae: Music genre from Jamaica|Flamenco: Art form from southern Spain|Techno: Electronic dance music from Detroit|Bossa nova: Style of samba from Rio de Janeiro|Blues: Music with roots in the Deep South|Punk rock: Fast and loud guitar music of the 1970s|Opera: Drama sung to an orchestra|Jazz: Music born in New Orleans',
  ],
  [
    /\b(?:theory|philosoph\w+|psycholog\w+|econom\w+|ideology|religio\w+|marxist|learning)\b/i,
    'Stoicism: Ancient Greek school of self-control|Inflation: General rise in prices|Placebo: Treatment that works only by belief|Game theory: Study of strategic decisions|Utilitarianism: View that the best act brings the most happiness|Behaviorism: Study of what people do, not what they think|Capitalism: Economic system built on private ownership|Nihilism: View that life has no meaning',
  ],
];

export const KINDRED: ReadonlyArray<{
  field: RegExp;
  subjects: ReadonlyArray<{ name: string; description: string }>;
}> = KINDRED_LINES.map(([field, line]) => ({
  field,
  subjects: line.split('|').map((entry) => {
    const [name = '', description = ''] = entry.split(': ');
    return { name, description };
  }),
}));

/**
 * Labels that hundreds of articles share, with other labels of the same family: three random
 * articles beside "Football league season" are a donkey, a mascot and a rugby player.
 */
export const LABEL_TWINS: ReadonlyArray<readonly [RegExp, readonly string[]]> = [
  [
    /^season of (?:a |the )?(?:\w+ )?television series$/i,
    [
      'Novel in a fantasy series',
      'Feature-length documentary',
      'Comic book series',
      'Touring stage show',
      'Radio drama in several parts',
      'Soundtrack album',
    ],
  ],
  [
    /^(?:sporting event|olympic|paralympic) delegation$/i,
    [
      'Olympic opening ceremony',
      'Table of medals won',
      'Bid to host the Games',
      'National sports federation',
      'Torch relay route',
      'Olympic training centre',
    ],
  ],
  [
    /^(?:chemical|organic|inorganic|pharmaceutical) compound$/i,
    ['Rare mineral', 'Metal alloy', 'Human hormone', 'Soil bacterium', 'Flowering plant'],
  ],
  [
    /^(?:medical condition|human disease|rare disease|genetic disorder)$/i,
    [
      'Surgical procedure',
      'Childhood vaccine',
      'Medical scanner',
      'Antibiotic medicine',
      'Hormone made by the body',
      'Muscle of the lower leg',
    ],
  ],
  [
    /^military unit$/i,
    ['Military base', 'Medal for bravery', 'Class of warships', 'Army training exercise'],
  ],
  [
    /^species of (?:legume|plant|flowering plant|orchid|grass|fern|moss|palm|cactus)s?$/i,
    ['Species of beetle', 'Species of freshwater fish', 'Species of fungus', 'Species of spider'],
  ],
  [
    /^genus of (?:fish|fishes|ray-finned fishes)$/i,
    ['Genus of moths', 'Genus of spiders', 'Genus of lizards', 'Genus of flowering plants'],
  ],
];

/** The sport in "Football league season", swapped for these to make the wrong answers. */
export const SWAPPED_SPORTS: ReadonlyArray<readonly [RegExp, readonly string[]]> = [
  [
    /\b(?:association football|football|soccer|basketball|volleyball|handball|ice hockey|rugby|cricket|baseball)\b/i,
    ['football', 'basketball', 'volleyball', 'handball', 'ice hockey', 'cricket', 'baseball'],
  ],
  [
    /\b(?:tennis|badminton|cycling|swimming|athletics|boxing|wrestling|golf|judo|taekwondo|fencing|rowing)\b/i,
    ['tennis', 'badminton', 'swimming', 'athletics', 'boxing', 'golf', 'judo', 'fencing', 'rowing'],
  ],
];

/** American college conferences, with the seasons they played under that name (about right is enough). */
export const COLLEGE_CONFERENCES: ReadonlyArray<readonly [string, number, number]> = [
  ['Southeastern Conference', 1933, 2100],
  ['Big Ten Conference', 1917, 2100],
  ['Atlantic Coast Conference', 1953, 2100],
  ['Southern Conference', 1921, 2100],
  ['Big 12 Conference', 1996, 2100],
  ['Big Eight Conference', 1957, 1996],
  ['Southwest Conference', 1914, 1996],
  ['Mid-American Conference', 1946, 2100],
  ['Missouri Valley Conference', 1907, 2100],
  ['Atlantic 10 Conference', 1976, 2100],
  ['Ivy League', 1954, 2100],
  ['Big East Conference', 1979, 2100],
  ['Big Sky Conference', 1963, 2100],
  ['Southwestern Athletic Conference', 1920, 2100],
  ['Southland Conference', 1963, 2100],
  ['Ohio Valley Conference', 1948, 2100],
  ['Conference USA', 1995, 2100],
  ['Mountain West Conference', 1999, 2100],
  ['Pacific Coast Conference', 1915, 1959],
  ['Pacific-10 Conference', 1978, 2011],
  ['Pac-12 Conference', 2011, 2100],
  ['Sun Belt Conference', 1976, 2100],
  ['Western Athletic Conference', 1962, 2100],
  ['Mid-Eastern Athletic Conference', 1970, 2100],
  ['Patriot League', 1986, 2100],
  ['Big South Conference', 1983, 2100],
  ['Metro Atlantic Athletic Conference', 1980, 2100],
  ['Lone Star Conference', 1931, 2100],
  ['American Athletic Conference', 2013, 2025],
  ['Northeast Conference', 1988, 2100],
  ['America East Conference', 1996, 2100],
  ['Atlantic Sun Conference', 2001, 2100],
  ['Yankee Conference', 1947, 1997],
  ['Big West Conference', 1988, 2100],
  ['West Coast Conference', 1989, 2100],
  ['Ohio Athletic Conference', 1902, 2100],
  ['North Central Conference', 1922, 2008],
  ['Rocky Mountain Conference', 1909, 1967],
  ['Border Conference', 1931, 1962],
  ['Southern Intercollegiate Athletic Association', 1894, 1942],
];

/** Channels and services of American series, with the longer names articles use for them. */
export const US_NETWORKS: ReadonlyArray<readonly [string, ...string[]]> = [
  ['NBC'],
  ['ABC', 'American Broadcasting Company'],
  ['CBS'],
  ['CBS All Access'],
  ['Fox', 'Fox Broadcasting Company', 'Fox Network'],
  ['The CW', 'CW'],
  ['The WB', 'WB'],
  ['UPN'],
  ['HBO'],
  ['HBO Max', 'Max'],
  ['Showtime'],
  ['Starz'],
  ['AMC'],
  ['FX'],
  ['FXX'],
  ['USA Network'],
  ['TNT'],
  ['TBS'],
  ['Syfy'],
  ['MTV'],
  ['VH1'],
  ['Bravo'],
  ['Lifetime'],
  ['Comedy Central'],
  ['Cartoon Network'],
  ['Adult Swim'],
  ['Nickelodeon'],
  ['Disney Channel'],
  ['Freeform'],
  ['ABC Family'],
  ['Netflix'],
  ['Hulu'],
  ['Disney+'],
  ['Amazon Prime Video', 'Prime Video'],
  ['Apple TV+', 'Apple TV'],
  ['Paramount+'],
  ['Peacock'],
];

/** Some counties of each American state; the article itself names the right one. */
export const US_COUNTIES: Readonly<Record<string, readonly string[]>> = {
  Alabama: list('Jefferson|Mobile|Madison|Baldwin|Tuscaloosa|Montgomery|Shelby|Cullman'),
  Arizona: list('Maricopa|Pima|Pinal|Yavapai|Mohave|Yuma|Coconino|Navajo'),
  Arkansas: list('Pulaski|Benton|Washington|Faulkner|Saline|Sebastian|Garland|Craighead'),
  California: list('Los Angeles|San Diego|Orange|Riverside|Kern|Fresno|Humboldt|Sonoma'),
  Colorado: list('Denver|El Paso|Boulder|Larimer|Weld|Pueblo|Mesa|La Plata'),
  Connecticut: list('Fairfield|Hartford|New Haven|New London|Litchfield|Middlesex|Tolland|Windham'),
  Florida: list('Miami-Dade|Broward|Palm Beach|Hillsborough|Orange|Duval|Leon|Monroe'),
  Georgia: list('Fulton|Gwinnett|Cobb|DeKalb|Chatham|Richmond|Bibb|Lowndes'),
  Idaho: list('Ada|Canyon|Kootenai|Bonneville|Bannock|Twin Falls|Latah|Blaine'),
  Illinois: list('Cook|DuPage|Lake|Will|Kane|Sangamon|Peoria|Champaign'),
  Indiana: list('Marion|Lake|Allen|Hamilton|St. Joseph|Elkhart|Vigo|Monroe'),
  Iowa: list('Polk|Linn|Scott|Johnson|Black Hawk|Woodbury|Dubuque|Story'),
  Kansas: list('Johnson|Sedgwick|Shawnee|Wyandotte|Douglas|Riley|Reno|Ford'),
  Kentucky: list('Jefferson|Fayette|Kenton|Boone|Warren|Hardin|Pike|Harlan'),
  Maine: list('Cumberland|York|Penobscot|Kennebec|Aroostook|Hancock|Knox|Oxford'),
  Maryland: list(
    "Montgomery|Prince George's|Baltimore|Anne Arundel|Howard|Frederick|Garrett|Worcester",
  ),
  Massachusetts: list('Middlesex|Worcester|Essex|Suffolk|Norfolk|Bristol|Plymouth|Berkshire'),
  Michigan: list('Wayne|Oakland|Macomb|Kent|Genesee|Washtenaw|Marquette|Saginaw'),
  Minnesota: list('Hennepin|Ramsey|Dakota|Anoka|Olmsted|St. Louis|Stearns|Itasca'),
  Mississippi: list('Hinds|Harrison|DeSoto|Rankin|Lee|Lauderdale|Warren|Lafayette'),
  Missouri: list('Jackson|St. Louis|Greene|Boone|Clay|Jasper|Cole|Taney'),
  Montana: list('Yellowstone|Missoula|Gallatin|Flathead|Cascade|Silver Bow|Glacier|Ravalli'),
  Nebraska: list('Douglas|Lancaster|Sarpy|Hall|Buffalo|Scotts Bluff|Cherry|Gage'),
  Nevada: list('Clark|Washoe|Elko|Lyon|Nye|Douglas|Churchill|Esmeralda'),
  'New Hampshire': list(
    'Hillsborough|Rockingham|Merrimack|Strafford|Grafton|Cheshire|Coös|Belknap',
  ),
  'New Jersey': list('Bergen|Essex|Hudson|Middlesex|Monmouth|Camden|Cape May|Sussex'),
  'New Mexico': list('Bernalillo|Santa Fe|Doña Ana|San Juan|Taos|McKinley|Otero|Chaves'),
  'New York': list('Erie|Monroe|Suffolk|Westchester|Albany|Onondaga|Oneida|St. Lawrence'),
  'North Carolina': list('Mecklenburg|Wake|Guilford|Forsyth|Buncombe|Durham|New Hanover|Dare'),
  'North Dakota': list('Cass|Burleigh|Grand Forks|Ward|Williams|Stark|Morton|McKenzie'),
  Ohio: list('Franklin|Cuyahoga|Hamilton|Summit|Lucas|Stark|Athens|Montgomery'),
  Oklahoma: list('Oklahoma|Tulsa|Cleveland|Comanche|Payne|Osage|Cherokee|Muskogee'),
  Oregon: list('Multnomah|Washington|Clackamas|Lane|Marion|Jackson|Deschutes|Klamath'),
  Pennsylvania: list('Allegheny|Bucks|Lancaster|Erie|Luzerne|Centre|Lackawanna|Cambria'),
  'Rhode Island': list('Providence|Kent|Washington|Newport|Bristol'),
  'South Carolina': list('Greenville|Richland|Charleston|Horry|Spartanburg|York|Beaufort|Aiken'),
  'South Dakota': list('Minnehaha|Pennington|Lincoln|Brown|Brookings|Meade|Lawrence|Codington'),
  Tennessee: list('Shelby|Davidson|Knox|Hamilton|Rutherford|Sumner|Sullivan|Sevier'),
  Texas: list('Harris|Dallas|Tarrant|Bexar|Travis|El Paso|Lubbock|Brewster'),
  Utah: list('Salt Lake|Utah|Davis|Weber|Cache|Iron|San Juan|Sanpete'),
  Vermont: list('Chittenden|Rutland|Windsor|Windham|Addison|Bennington|Orleans|Franklin'),
  Virginia: list('Fairfax|Loudoun|Prince William|Henrico|Chesterfield|Albemarle|Augusta|Wise'),
  Washington: list('King|Pierce|Snohomish|Spokane|Clark|Whatcom|Yakima|Kitsap'),
  'West Virginia': list('Kanawha|Berkeley|Cabell|Monongalia|Wood|Raleigh|Mercer|Ohio'),
  Wisconsin: list('Milwaukee|Dane|Waukesha|Brown|Racine|Door|La Crosse|Eau Claire'),
  Wyoming: list('Laramie|Natrona|Campbell|Sweetwater|Fremont|Albany|Teton|Park'),
};
