// Estilo de cada artista da biblioteca do Sonora.
// As músicas baixadas do YouTube vêm com o gênero "Music" e o ano do upload, então o app não
// conseguia descobrir o estilo sozinho. Esta lista resolve isso. Para um artista novo, é só
// colocar o nome dele (como aparece no app) na lista do estilo certo.
// Também vale para canais que subiram a música (ex.: "RHINO", "Highway to Hell").
(function (root) {
const ESTILO_ARTISTAS = {
  rock_classico: [
    'AC', 'AC/DC', 'Aerosmith', 'Alice Cooper', 'Black Sabbath', 'Bob Seger & The Silver Bullet Band', 'Bon Jovi', 'Boston',
    'Creedence Clearwater Revival', 'Danzig', 'Deep Purple', 'Def Leppard', 'Dire Straits', 'Down Under Devils', 'Eagles',
    'George Thorogood & The Destroyers', "Guns N' Roses", 'Heart', 'Highway to Hell', 'Iron Maiden', 'Joan Jett & the Blackhearts',
    'Journey', 'Judas Priest', 'Kansas', 'Kiss', 'Krokus', 'Led Zeppelin', 'Megadeth', 'Metallica', 'Mötley Crüe', 'Motörhead',
    'Ozzy Osbourne', 'Pink Floyd', 'Poison', 'Queen', 'Queen Official', 'Quiet Riot', 'Rock Heroes', 'RPM', 'Scorpions',
    'Steppenwolf', 'Survivor', 'Survivor Band', 'The Beatles', 'The Clash', 'The Hollies', 'The Rolling Stones', 'Timeless Music',
    'Twisted Sister', 'Van Halen', 'Whitesnake', 'ZZ Top', 'CoverSideMusic',
  ],
  rock: [
    '3 Doors Down', 'Arctic Monkeys', 'Audioslave', 'Autumn Kings', 'Avenged Sevenfold', 'Blur', 'Breaking Benjamin', 'Brian Tyler',
    'Charlie Brown Jr.', 'Creed', 'Daniel Kendall', 'Deftones', 'Disturbed', 'Dope', 'Drowning Pool', 'Dylan Leraix II',
    'Escape The Fate', 'Evanescence', 'Fame On Fire', 'First to Eleven', 'Foo Fighters', 'From Ashes To New', 'Goo Goo Dolls',
    'Goodbye June', 'Hoobastank', 'Hush', 'Jay Smith', 'KALEO', 'Kid Rock', 'Kings Of Leon', 'Lenny Kravitz', 'Limp Bizkit',
    'Linkin Park', 'Måneskin', 'Nickelback', 'Nirvana', 'No Resolve', 'O Rappa', 'Oh The Larceny', 'Pearl Jam', 'R.E.M.', 'remhq',
    'Radiohead', 'Rammstein', 'Red Hot Chili Peppers', 'RIVERA NOGALES ANDERSON', 'Rob Zombie', 'Seether', 'Sheryl Crow',
    'Skillet', 'Slipknot', 'Spiderbait', 'Staind', 'System Of A Down', 'The Calling', 'The Cranberries', 'The Dolly Rocker Movement',
    'The Neighbourhood', 'The Offspring', 'The White Stripes', 'Thousand Foot Krutch', 'Three Days Grace',
  ],
  flashback: [
    '4 Non Blondes', '86djmiguel', 'A Touch Of Class', 'ATC - A Touch of Class', 'a-ha', 'ABBA', 'Ace of Base', 'Air Supply',
    'Alice Deejay', 'Alice DJ', 'Alphaville', 'Alphaville (official)', 'Arcade', 'Asia', 'B. J. Thomas', 'Backstreet Boys', 'Bee Gees',
    'beegees', 'Berlin', 'Billy Idol', 'Billy Ocean', 'Blondie', 'Boney M.', 'Bonnie Tyler', 'breakmachine', 'Bronski Beat',
    'Bruce Springsteen', 'Bryan Adams', 'C.C. Catch', 'C&C Music Factory', 'C+C Music Factory', 'Cameo', 'Captain Hollywood Project',
    'CARDIO DANCE WITH CLAU & PATY', 'Carl Douglas', 'Chicago Band', 'Club Music 80', 'Corona', 'Crowded House', 'Culture Beat',
    'Culture Club', 'Cutting Crew', 'Cyndi Lauper', 'Daryl Hall & John Oates', 'Dazz Band', 'deadoralivetv', 'DECADR',
    'Depeche Mode', 'DESIRELESS', 'Donna Summer', 'Duran Duran', 'Earth, Wind & Fire', 'Elton John', 'Erasure (Official)', 'Erika',
    'EURODANCE HD Clips', 'Europe', 'Eurythmics', 'Fine Young Cannibals', 'Fleetwood Mac', 'Foreigner', 'Freddie Mercury', 'gaffeTV',
    'GamerHub | NundoGen', 'George Michael', 'Haddaway', 'Huey Lewis & The News', 'Ice MC', 'INXS', 'Irene Cara', 'jrrr90',
    'KateBushMusic', 'KC and The Sunshine Band', 'KC', 'Kenny Loggins', 'Kim Carnes', 'La Bouche', 'Laura Branigan', 'Limahl',
    'Lipps Inc.', 'London Records', 'M.C. Hammer', 'MC HAMMER', 'Madonna', 'Maxi Cioni', 'Men At Work', 'Michael Jackson',
    'Michael Sembello', 'Modern Talking', 'Modern Talking Offiziell', 'Montag Studios GmbH', 'MrMisterOfficial', 'Musz Ko',
    'Myles Frost', 'nailofgilead', 'New Tribute Kings', 'No Doubt', 'No Mercy', 'NoelVEVO', 'NostalGeek', 'Olivia Newton-John',
    'Orlando L.', 'Patrice Rushen', 'Patrick Hernandez', 'Patrick Swayze', 'Pet Shop Boys', 'Phil Collins', 'Prince',
    'Prince & The Revolution', 'Ray Parker Jr.', 'Real McCoy', 'reallifeexperience', 'Red Bullet', 'RHINO', 'Rick Astley',
    'Rick James', 'Right Said Fred', 'Rockwell', 'RockwellVEVO', 'Roxette', 'Rufus', 'Rutuzitu82', 'sabrina',
    'Sandra Lauer Cretu Official', 'Scatman John', 'Scatman John Official YouTube Channel', 'Simple Minds', 'SNAP!', 'Starship',
    'suhoruch', 'Suzanne Vega', 'Taj Tracks', 'Talk Talk band', 'taylordayne', 'Tears For Fears', 'Technotronic', 'TELE DIAMANTE',
    'The Emotions', 'The Jacksons', 'The Outfield', 'TheOutfieldVEVO', 'The Pointer Sisters', 'The Police', 'The Tokens', 'Tina Turner',
    'TOTO', 'Toto', 'U.S.A. For Africa', 'Ultramixx', 'UnidiscMusic', 'Vanilla Ice', 'Wham!', 'WhenInRomeVEVO', 'Whitney Houston',
    'Will Smith',
  ],
  pop: [
    'Alex Warren', 'BDO', 'Benson Boone', 'Brandon Beal', 'Bruno Mars', 'Capital Cities', 'Chris Watson', 'Christina Aguilera',
    'CKay', 'Coldplay', 'Daft Punk', 'Daniel D.', 'DJ Goja', 'DJ MIX PROJECT', 'DJ Snake', 'DNCE', 'Dominic Fike', 'Enrique Iglesias',
    'Fifth Harmony', 'Flo Rida', 'Gnarls Barkley', 'Gorillaz', 'Gotye', 'Gym Class Heroes', 'Iggy Azalea', 'Imagine Dragons',
    'Inutilismo', 'Jason Derulo', 'Junior Senior', 'Justin Bieber', 'Justin Timberlake', 'Lady Gaga', 'Lorde', 'LVCAS', 'Madcon',
    'Maroon 5', 'Miley Cyrus', 'Nelly Furtado', 'OneRepublic', 'Pharrell Williams', 'Pitbull', "Rag'n'Bone Man", 'Rema', 'Rihanna',
    'Sabl3', 'Sable', 'Sia', 'The Black Eyed Peas', 'The Pussycat Dolls', 'The Script', 'The Weeknd', 'WILLOW', 'WizTheMc',
  ],
  rnb: [
    'Amy Winehouse', 'B2K', 'Beyoncé', 'Bill Withers', 'Bobby Brown', 'Bobby Caldwell', 'Brandy', 'Chris Brown', 'Guy',
    'Jalen Ngonda', 'Jay Sean', 'Josh Fawaz', 'K-Ci & JoJo', 'Keyshia Cole', 'Luther Vandross', 'Mariah Carey', 'Mark Morrison',
    'Mary J. Blige', 'Ne-Yo', 'New Edition', 'Nina Sky', 'Sade', 'Seal', 'Soul For Real', 'Teddy Swims', 'Tevin Campbell',
    'Timbaland', 'TLC', 'Tommy Richman', 'Toni Braxton', 'Tuxedo', 'Usher',
  ],
  rap: [
    '2Pac', '50 Cent', 'Akon', 'Ayo & Teo', 'Bad Meets Evil', 'Chamillionaire', 'DaBaby', 'Delinquent Habits',
    'DJ Chad Wildman', 'DJ Pone', 'Dr. Dre', 'Drake', 'Drake Media', 'Eminem', 'Fat Joe', 'Future', 'G-Unit', 'GANGSTER SEDAN',
    'HOPE MUSIC', 'J. Cole', 'JAŸ-Z', 'Joe Budden', 'Juicy J', 'Key Glock', 'Lil Tecca', 'Lil Uzi Vert', 'Lil Wayne', 'LL COOL J',
    'Ludacris', 'Macklemore & Ryan Lewis', 'Nelly', 'Petey Pablo', 'Pop Smoke', 'Post Malone', 'Puri', 'RUFFAS', 'Soulja Boy Tell\'em',
    'Teriyaki Boyz', 'The Beatnuts', 'The Game', 'Tyga', 'Young Thug', 'Миша Смит',
  ],
  rap_br: [
    'Borges', 'Filipe Ret', 'Hungria', 'Hungria Hip Hop', 'Jé Santiago', 'Jogzz', 'Jovem Dex', 'Kalli', 'Kawe', 'KayBlack',
    'Lil Whind', 'Major RD', 'Matuê', 'Pacificadores', 'R.A.V', 'Recayd Mob', 'Sidoka', 'Teto', 'Tribo da Periferia', 'Veigh',
    'Vulgo FK', 'Yago Oproprio',
  ],
  funk: [
    'BIBIM BAM', 'Canal KondZilla', 'DENNIS', 'Detagaz', 'DJ Biel do Furduncinho', 'DJ Dart', 'DJ Fepas', 'DJ Gjota', 'DJ Guina',
    'DJ Guuga', 'DJ Holanda', 'DJ JAJA', 'Dj Jaja', 'DJ Japa NK', 'DJ Lucas Beat', 'DJ LW', 'DJ NpcSize', 'DJ RB7 BEAT', 'Dj Samir',
    'DJ TOPO', 'Dj Vm', 'DJ W-BEATZ', 'DJ Yuri Martins', 'Djay L Beats', 'Funk 24por48', 'JC NO BEAT', 'Kew', 'Lou Garcia',
    'Luanzera', 'LucasDJ', 'Lukkas', 'MAGOTH TTK', 'Metralha dos Bailes', 'PEDRO SAMPAIO', 'Perera Dj', 'Sr. Dart', 'Vale Records',
    'Ventura',
  ],
  phonk: [
    '$atori Zoom', 'Akhmedov', 'ANDROMEDA', 'ATLXS', 'Avenxir', 'bxkq', 'Cape', 'Codet', 'DeeppeeD', 'Dianasty', 'DJ ORBITAL',
    'DJ SKZ', 'DJREWM', 'DR MØB', 'Eternxlkz', 'h6itam', 'HDN', 'Hwungii', 'ICEDMANE', 'ItsInochi', 'JXCEZ', 'Kobe Mane',
    'Mickey 9s', 'N1VALL', 'nightfxrce', 'notdjfake', 'NVRXMARV', 'Nxppy', 'Paul-kun', 'Phonknight', 'Pxlish Beatz', 'Rubikdice',
    'sma$her', 'Sr. Sider', 'SXYGX', 'TWXNY', 'WUYS', 'yatashi', 'Z1NKED', 'Zericxxn', 'ZXKAI',
  ],
  eletronica: [
    'Aaron Smith', 'Abé', 'Adam Port', 'Alok', 'Amarasco', 'Bob Sinclar', 'Calvin Harris', 'David Guetta', 'Gaullin', 'HEDEGAARD',
    'HUGEL', 'Hyper', 'JAADE', 'Jilax', 'KATO', 'Kungs', 'Leo Marlow', 'Lion', 'Maxximal', 'Nathan Well', 'Nenadid', 'NM', 'Nolen Voss',
    'NOYA', 'Orion Thorne', 'Overgrown', 'Player & Remady feat. MC Roby Rob', 'Prezioso', 'Rain Paris', 'Regard', 'Sgt Slick',
    'SK.music', 'Stromae', 'Swedish House Mafia', 'The Crystal Method', 'The Prodigy', 'Tom Right', 'Topic', 'Velvet Smoke',
    'We Are Not Friends', 'Yellow Claw',
  ],
  country: [
    'Chayce Beckham', 'Dark Country Boy', 'Iron River', 'Rascal Flatts', 'Rising Drifter', 'Shaboozey', 'Southern Dark Country',
    'The Dark Country West Music', 'Thomas Rhett',
  ],
  sertanejo: ['CountryBeat', 'Jeninho'],
  latina: ['Don Miguelo', 'J Balvin', 'Santana', 'Shakira'],
  reggae: ['bool', 'Sean Paul', 'Shaggy'],
};
if (typeof module !== 'undefined' && module.exports) module.exports = ESTILO_ARTISTAS;
else root.ESTILO_ARTISTAS = ESTILO_ARTISTAS;
})(typeof window !== 'undefined' ? window : globalThis);
