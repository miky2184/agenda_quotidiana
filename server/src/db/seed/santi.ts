/**
 * Santo del giorno — calendario italiano (anno bisestile: 366 voci, incluso il 29 febbraio).
 * Un array per mese; l'indice è (giorno - 1).
 */
export const SANTI: string[][] = [
  // Gennaio
  [
    "Maria Santissima Madre di Dio", "Santi Basilio Magno e Gregorio Nazianzeno", "Santissimo Nome di Gesù",
    "Sant'Angela da Foligno", "San Giovanni Nepomuceno Neumann", "Epifania del Signore", "San Raimondo di Peñafort",
    "San Severino abate", "Sant'Adriano di Canterbury", "San Gregorio di Nissa", "Sant'Igino papa",
    "San Bernardo da Corleone", "Sant'Ilario di Poitiers", "San Felice da Nola", "San Mauro abate",
    "San Marcello I papa", "Sant'Antonio abate", "Santa Margherita d'Ungheria", "San Mario martire",
    "San Sebastiano martire", "Sant'Agnese", "San Vincenzo diacono", "Sant'Emerenziana",
    "San Francesco di Sales", "Conversione di San Paolo", "Santi Timoteo e Tito", "Sant'Angela Merici",
    "San Tommaso d'Aquino", "San Valerio vescovo", "Santa Martina vergine", "San Giovanni Bosco",
  ],
  // Febbraio
  [
    "Santa Verdiana", "Presentazione del Signore", "San Biagio", "Sant'Andrea Corsini", "Sant'Agata",
    "San Paolo Miki e compagni", "San Riccardo", "Santa Giuseppina Bakhita", "Sant'Apollonia",
    "Santa Scolastica", "Beata Vergine Maria di Lourdes", "Sant'Eulalia di Barcellona", "San Benigno martire",
    "San Valentino", "Santi Faustino e Giovita", "Santa Giuliana", "Santi Sette Fondatori dei Servi di Maria",
    "San Simeone vescovo", "San Corrado Confalonieri", "Santi Francesco e Giacinta Marto", "San Pier Damiani",
    "Cattedra di San Pietro", "San Policarpo", "San Sergio martire", "San Cesario di Nazianzo",
    "San Porfirio di Gaza", "San Gabriele dell'Addolorata", "San Romano abate", "Sant'Osvaldo di Worcester",
  ],
  // Marzo
  [
    "Sant'Albino", "Sant'Agnese di Boemia", "Santa Cunegonda", "San Casimiro", "San Giovanni Giuseppe della Croce",
    "Santa Coletta", "Sante Perpetua e Felicita", "San Giovanni di Dio", "Santa Francesca Romana",
    "San Simplicio papa", "San Costantino re", "San Luigi Orione", "Santa Patrizia", "Santa Matilde",
    "Santa Luisa de Marillac", "Sant'Eriberto", "San Patrizio", "San Cirillo di Gerusalemme", "San Giuseppe",
    "Sant'Alessandra", "San Nicola di Flüe", "Santa Lea", "San Turibio de Mogrovejo", "Santa Caterina di Svezia",
    "Annunciazione del Signore", "Sant'Emanuele", "San Ruperto di Salisburgo", "San Sisto III papa",
    "San Secondo di Asti", "San Leonardo Murialdo", "San Beniamino",
  ],
  // Aprile
  [
    "Sant'Ugo di Grenoble", "San Francesco di Paola", "San Riccardo di Chichester", "Sant'Isidoro di Siviglia",
    "San Vincenzo Ferrer", "San Pietro da Verona", "San Giovanni Battista de La Salle", "San Dionigi di Corinto",
    "Santa Maria di Cleofa", "San Terenzio", "San Stanislao", "San Giulio I papa", "San Martino I papa",
    "Santa Liduina", "San Damiano de Veuster", "Santa Bernadette Soubirous", "Sant'Aniceto papa", "San Galdino",
    "San Leone IX papa", "Sant'Agnese di Montepulciano", "Sant'Anselmo d'Aosta", "San Caio papa", "San Giorgio",
    "San Fedele da Sigmaringen", "San Marco evangelista", "San Cleto papa", "Santa Zita",
    "Santa Gianna Beretta Molla", "Santa Caterina da Siena", "San Pio V papa",
  ],
  // Maggio
  [
    "San Giuseppe lavoratore", "Sant'Atanasio", "Santi Filippo e Giacomo apostoli", "San Floriano",
    "Sant'Angelo di Sicilia", "San Domenico Savio", "Santa Rosa Venerini", "San Vittore il Moro", "San Pacomio",
    "San Cataldo", "Sant'Ignazio da Laconi", "San Pancrazio", "Beata Vergine Maria di Fatima",
    "San Mattia apostolo", "Sant'Isidoro agricoltore", "Sant'Ubaldo", "San Pasquale Baylon",
    "San Giovanni I papa", "San Celestino V papa", "San Bernardino da Siena", "Sant'Eugenio de Mazenod",
    "Santa Rita da Cascia", "San Desiderio", "Beata Vergine Maria Ausiliatrice", "San Beda il Venerabile",
    "San Filippo Neri", "Sant'Agostino di Canterbury", "San Germano di Parigi", "San Paolo VI papa",
    "Santa Giovanna d'Arco", "Visitazione della Beata Vergine Maria",
  ],
  // Giugno
  [
    "San Giustino martire", "Santi Marcellino e Pietro", "San Carlo Lwanga e compagni", "San Francesco Caracciolo",
    "San Bonifacio", "San Norberto", "Sant'Antonio Maria Gianelli", "San Medardo", "Sant'Efrem",
    "Beata Diana d'Andalò", "San Barnaba apostolo", "Sant'Onofrio", "Sant'Antonio di Padova",
    "Sant'Eliseo profeta", "San Vito", "Santi Quirico e Giulitta", "San Ranieri di Pisa",
    "San Gregorio Barbarigo", "San Romualdo", "San Silverio papa", "San Luigi Gonzaga", "San Paolino da Nola",
    "San Giuseppe Cafasso", "Natività di San Giovanni Battista", "San Guglielmo da Vercelli",
    "Santi Giovanni e Paolo martiri", "San Cirillo d'Alessandria", "Sant'Ireneo di Lione",
    "Santi Pietro e Paolo", "Santi Primi Martiri della Chiesa di Roma",
  ],
  // Luglio
  [
    "San Teobaldo", "Sant'Ottone di Bamberga", "San Tommaso apostolo", "Sant'Elisabetta di Portogallo",
    "Sant'Antonio Maria Zaccaria", "Santa Maria Goretti", "Sant'Edda", "Santi Aquila e Priscilla",
    "Santa Veronica Giuliani", "Sante Rufina e Seconda", "San Benedetto da Norcia", "San Giovanni Gualberto",
    "Sant'Enrico imperatore", "San Camillo de Lellis", "San Bonaventura",
    "Beata Vergine Maria del Monte Carmelo", "Sant'Alessio", "San Federico di Utrecht", "Sant'Arsenio",
    "Sant'Elia profeta", "San Lorenzo da Brindisi", "Santa Maria Maddalena", "Santa Brigida di Svezia",
    "Santa Cristina", "San Giacomo apostolo", "Santi Gioacchino e Anna", "San Pantaleone",
    "Santi Nazario e Celso", "Santa Marta", "San Pietro Crisologo", "Sant'Ignazio di Loyola",
  ],
  // Agosto
  [
    "Sant'Alfonso Maria de' Liguori", "Sant'Eusebio di Vercelli", "Santa Lidia", "San Giovanni Maria Vianney",
    "Madonna della Neve", "Trasfigurazione del Signore", "San Gaetano da Thiene", "San Domenico di Guzmán",
    "Santa Teresa Benedetta della Croce", "San Lorenzo", "Santa Chiara d'Assisi",
    "Santa Giovanna Francesca de Chantal", "Santi Ponziano e Ippolito", "San Massimiliano Kolbe",
    "Assunzione della Beata Vergine Maria", "San Rocco", "San Giacinto", "Sant'Elena imperatrice",
    "San Giovanni Eudes", "San Bernardo di Chiaravalle", "San Pio X papa", "Beata Vergine Maria Regina",
    "Santa Rosa da Lima", "San Bartolomeo apostolo", "San Luigi IX re di Francia", "Sant'Alessandro di Bergamo",
    "Santa Monica", "Sant'Agostino d'Ippona", "Martirio di San Giovanni Battista", "Santi Felice e Adautto",
    "San Raimondo Nonnato",
  ],
  // Settembre
  [
    "Sant'Egidio abate", "Sant'Elpidio abate", "San Gregorio Magno", "Santa Rosalia", "Santa Teresa di Calcutta",
    "San Zaccaria profeta", "Santa Regina", "Natività della Beata Vergine Maria", "San Pietro Claver",
    "San Nicola da Tolentino", "Santi Proto e Giacinto", "Santissimo Nome di Maria", "San Giovanni Crisostomo",
    "Esaltazione della Santa Croce", "Beata Vergine Maria Addolorata", "Santi Cornelio e Cipriano",
    "San Roberto Bellarmino", "San Giuseppe da Copertino", "San Gennaro", "Santi Andrea Kim e compagni",
    "San Matteo apostolo", "San Maurizio", "San Pio da Pietrelcina", "San Pacifico da San Severino",
    "San Cleofa", "Santi Cosma e Damiano", "San Vincenzo de' Paoli", "San Venceslao",
    "Santi Michele, Gabriele e Raffaele arcangeli", "San Girolamo",
  ],
  // Ottobre
  [
    "Santa Teresa di Gesù Bambino", "Santi Angeli Custodi", "San Gerardo di Brogne", "San Francesco d'Assisi",
    "Santa Faustina Kowalska", "San Bruno", "Beata Vergine Maria del Rosario", "San Giovanni Calabria",
    "San Dionigi di Parigi", "San Daniele Comboni", "San Giovanni XXIII papa", "San Wilfrido",
    "Sant'Edoardo re", "San Callisto I papa", "Santa Teresa d'Avila", "Santa Margherita Maria Alacoque",
    "Sant'Ignazio di Antiochia", "San Luca evangelista", "San Paolo della Croce", "Santa Maria Bertilla Boscardin",
    "Sant'Orsola", "San Giovanni Paolo II papa", "San Giovanni da Capestrano", "Sant'Antonio Maria Claret",
    "San Crispino", "Sant'Evaristo papa", "San Fiorenzo", "Santi Simone e Giuda apostoli",
    "San Narciso di Gerusalemme", "San Germano di Capua", "San Volfango",
  ],
  // Novembre
  [
    "Tutti i Santi", "Commemorazione dei Defunti", "San Martino de Porres", "San Carlo Borromeo",
    "Santi Elisabetta e Zaccaria", "San Leonardo", "San Prosdocimo", "San Goffredo",
    "Dedicazione della Basilica Lateranense", "San Leone Magno", "San Martino di Tours", "San Giosafat",
    "Sant'Omobono", "San Serapione", "Sant'Alberto Magno", "Santa Margherita di Scozia",
    "Santa Elisabetta d'Ungheria", "Sant'Oddone di Cluny", "San Fausto", "Sant'Ottavio",
    "Presentazione della Beata Vergine Maria", "Santa Cecilia", "San Clemente I papa",
    "Santi Andrea Dung-Lac e compagni", "Santa Caterina d'Alessandria", "San Leonardo da Porto Maurizio",
    "San Virgilio di Salisburgo", "San Giacomo della Marca", "San Saturnino", "Sant'Andrea apostolo",
  ],
  // Dicembre
  [
    "Sant'Eligio", "Santa Bibiana", "San Francesco Saverio", "Santa Barbara", "San Saba abate",
    "San Nicola di Bari", "Sant'Ambrogio", "Immacolata Concezione", "San Juan Diego",
    "Beata Vergine Maria di Loreto", "San Damaso I papa", "Beata Vergine Maria di Guadalupe", "Santa Lucia",
    "San Giovanni della Croce", "Santa Virginia Centurione Bracelli", "Sant'Adelaide", "San Lazzaro",
    "San Graziano di Tours", "Sant'Anastasio I papa", "San Domenico di Silos", "San Pietro Canisio",
    "Santa Francesca Saverio Cabrini", "San Giovanni da Kety", "Santi Adamo ed Eva", "Natale del Signore",
    "Santo Stefano", "San Giovanni apostolo ed evangelista", "Santi Innocenti martiri", "San Tommaso Becket",
    "San Felice I papa", "San Silvestro I papa",
  ],
];
