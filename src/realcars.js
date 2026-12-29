// Real cars: makers' figures for power, weight, 0-100 km/h and top speed. Braking (100-0 km/h, in metres) is a typical
// tested value where there is one, else worked out from the kind of car. Spring rates are rarely published, so the
// suspension comes from the kind of car: how fast it bobs (Hz), and how far it leans and dives (degrees at 1 g).
const G = 9.81;

// grip: cornering in g. hz: ride frequency. roll, dive: degrees at 1 g. damp: share of critical. travel: metres.
export const KINDS = {
  f1: { label: 'Formula 1 car', grip: 1.9, brake: 17, hz: 5, roll: 0.25, dive: 0.3, damp: 0.75, travel: 0.03, down: 0.00028, cg: 0.28, loose: 0.93 },
  race: { label: 'Race car', grip: 1.6, brake: 28, hz: 3.4, roll: 0.7, dive: 0.7, damp: 0.7, travel: 0.05, down: 0.00016, cg: 0.4, loose: 0.93 },
  hyper: { label: 'Hypercar', grip: 1.35, brake: 31, hz: 2.4, roll: 1.4, dive: 1.1, damp: 0.6, travel: 0.07, down: 0.00005, cg: 0.45, loose: 0.93 },
  super: { label: 'Supercar', grip: 1.2, brake: 33, hz: 2.1, roll: 1.8, dive: 1.4, damp: 0.55, travel: 0.08, cg: 0.47, loose: 0.9 },
  sport: { label: 'Sports car', grip: 1.05, brake: 35, hz: 1.8, roll: 2.6, dive: 1.9, damp: 0.45, travel: 0.09, cg: 0.5, loose: 0.88 },
  hot: { label: 'Sporty car', grip: 0.98, brake: 36, hz: 1.6, roll: 3.2, dive: 2.3, damp: 0.4, travel: 0.1, cg: 0.53, loose: 0.9 },
  family: { label: 'Family car', grip: 0.88, brake: 38, hz: 1.3, roll: 4.6, dive: 3, damp: 0.32, travel: 0.12, cg: 0.55, loose: 0.95 },
  muscle: { label: 'Muscle car', grip: 0.92, brake: 38, hz: 1.45, roll: 3.9, dive: 2.8, damp: 0.35, travel: 0.11, cg: 0.53, loose: 0.8 },
  suv: { label: 'SUV', grip: 0.82, brake: 39, hz: 1.35, roll: 5, dive: 3.2, damp: 0.34, travel: 0.14, cg: 0.68, loose: 0.95 },
  offroad: { label: 'Off-roader', grip: 0.74, brake: 43, hz: 1.2, roll: 6.6, dive: 4, damp: 0.3, travel: 0.17, cg: 0.75, loose: 0.93 },
  classic: { label: 'Classic car', grip: 0.75, brake: 48, hz: 1.15, roll: 6.2, dive: 3.8, damp: 0.26, travel: 0.13, cg: 0.53, loose: 0.82 },
  oldsport: { label: 'Classic sports car', grip: 0.88, brake: 42, hz: 1.5, roll: 3.8, dive: 2.6, damp: 0.35, travel: 0.1, cg: 0.48, loose: 0.82 },
  truck: { label: 'Truck or van', grip: 0.65, brake: 48, hz: 1.5, roll: 6, dive: 3.4, damp: 0.28, travel: 0.13, cg: 0.95, loose: 0.95 },
  bike: { label: 'Motorbike', grip: 1.15, brake: 38, hz: 1.9, roll: 0, dive: 3.6, damp: 0.4, travel: 0.12, cg: 0.6, loose: 0.95 },
};

// name; other names | hp | kg | 0-100 s | top km/h | 100-0 m or - | driven wheels | kind
// A * after the name: some of its figures were never published and are estimates.
const TABLE = `
Ferrari SF90 (F1 2019)*; ferrari f1 2019, sf90 f1, ferrari sf90 formula 1|990|743|2.6|345|17|r|f1
Mercedes W11 (F1 2020)*; mercedes f1 2020, w11|1020|746|2.6|350|17|r|f1
Red Bull RB19 (F1 2023)*; red bull f1 2023, rb19, red bull f1|1000|798|2.6|350|17|r|f1
McLaren MP4/4 (F1 1988)*; mclaren f1 1988, mp4 4, senna f1|680|540|2.9|330|22|r|f1
Ferrari F2004 (F1 2004)*; ferrari f1 2004, f2004|900|605|2.5|360|18|r|f1
Formula 1 car*; f1 car, formula 1, formula one|1000|798|2.6|345|17|r|f1
Porsche 919 Hybrid*; 919 evo, porsche lmp1|900|875|2.4|340|24|a|race
Porsche 911 GT3 R (992)*; 911 gt3 cup, gt3 r|565|1250|3.2|285|28|r|race
McLaren F1; mclaren f1 1993, mclaren f1 1992|627|1138|3.2|386|38|r|super
McLaren P1|916|1490|2.8|350|30|r|hyper
McLaren Senna|800|1309|2.8|335|30|r|hyper
McLaren 720S|720|1419|2.9|341|30|r|super
McLaren 765LT|765|1339|2.8|330|30|r|super
McLaren 570S|570|1440|3.2|328|33|r|super
McLaren Artura|680|1498|3.0|330|31|r|super
McLaren Speedtail*|1050|1550|3.0|403|-|r|hyper
Ferrari SF90 Stradale; sf90|1000|1570|2.5|340|29.5|a|hyper
Ferrari LaFerrari|963|1430|2.9|350|31|r|hyper
Ferrari Enzo|660|1365|3.65|350|34|r|super
Ferrari F50|520|1230|3.7|325|37|r|super
Ferrari F40|478|1235|4.1|324|38|r|oldsport
Ferrari 288 GTO|400|1160|4.9|305|-|r|oldsport
Ferrari Testarossa|390|1506|5.8|290|-|r|oldsport
Ferrari F355; f355 berlinetta|380|1350|4.7|295|37|r|sport
Ferrari 360 Modena|400|1390|4.5|295|37|r|sport
Ferrari F430|490|1449|4.0|315|34|r|super
Ferrari 458 Italia; ferrari 458|570|1485|3.4|325|32.5|r|super
Ferrari 458 Spider|570|1530|3.4|320|33|r|super
Ferrari 488 GTB; ferrari 488|670|1475|3.0|330|31|r|super
Ferrari 488 Pista|720|1385|2.85|340|30|r|super
Ferrari F8 Tributo; ferrari f8|720|1435|2.9|340|30|r|super
Ferrari 296 GTB|830|1470|2.9|330|29|r|super
Ferrari 812 Superfast|800|1630|2.9|340|32|r|super
Ferrari F12berlinetta; ferrari f12|740|1630|3.1|340|33|r|super
Ferrari Roma|620|1570|3.4|320|32|r|super
Ferrari Purosangue|725|2170|3.3|310|33|a|hyper
Lamborghini Huracan LP 610-4; lamborghini huracan|610|1532|3.2|325|31.9|a|super
Lamborghini Huracan Performante|640|1382|2.9|325|31|a|super
Lamborghini Huracan STO|640|1339|3.0|310|30|r|super
Lamborghini Aventador LP 700-4; lamborghini aventador|700|1575|2.9|350|33|a|super
Lamborghini Aventador SVJ|770|1525|2.8|350|30|a|super
Lamborghini Revuelto|1015|1772|2.5|350|31|a|hyper
Lamborghini Gallardo LP 560-4; lamborghini gallardo|560|1410|3.7|325|34|a|super
Lamborghini Murcielago LP 640; lamborghini murcielago|640|1665|3.4|340|35|a|super
Lamborghini Diablo|492|1576|4.5|325|-|r|oldsport
Lamborghini Countach LP5000 QV; lamborghini countach|455|1490|4.9|295|-|r|oldsport
Lamborghini Miura|350|1125|6.7|280|-|r|classic
Lamborghini Urus|650|2200|3.6|305|33.7|a|suv
Bugatti Veyron 16.4; bugatti veyron|1001|1888|2.5|407|31.4|a|hyper
Bugatti Chiron|1500|1995|2.4|420|31.3|a|hyper
Bugatti EB110 GT; eb110|560|1620|3.5|342|-|a|super
Koenigsegg Agera RS|1160|1395|2.8|447|30|r|hyper
Koenigsegg Jesko*|1600|1420|2.5|480|-|r|hyper
Koenigsegg Regera|1500|1628|2.8|410|-|r|hyper
Pagani Huayra|730|1350|3.0|370|33|r|hyper
Pagani Zonda C12 S; pagani zonda|555|1250|3.7|335|-|r|super
Rimac Nevera|1914|2300|1.85|412|-|a|hyper
Aston Martin Valkyrie*|1160|1355|2.5|350|-|r|hyper
Aston Martin DB5|286|1465|8.0|233|-|r|classic
Aston Martin DB11|608|1770|3.9|322|34|r|sport
Aston Martin DBS Superleggera|725|1693|3.4|340|34|r|super
Aston Martin Vantage; vantage v8|510|1530|3.6|314|34|r|sport
Porsche 911 Carrera (992); porsche 911, 911 carrera, 992|385|1505|4.2|293|33|r|sport
Porsche 911 Turbo S (992); 911 turbo s|650|1640|2.7|330|30|a|super
Porsche 911 GT3 (992); 911 gt3, porsche gt3|510|1418|3.9|320|30.5|r|super
Porsche 911 GT3 RS (992); 911 gt3 rs, gt3 rs|525|1450|3.2|296|29|r|super
Porsche 911 GT2 RS (991); 911 gt2 rs|700|1470|2.8|340|30|r|super
Porsche 911 Turbo (930); porsche 930|300|1300|5.4|260|-|r|oldsport
Porsche 911 Carrera RS 2.7|210|975|5.8|245|-|r|oldsport
Porsche 918 Spyder|887|1674|2.6|345|31|a|hyper
Porsche Carrera GT|612|1380|3.9|330|33|r|super
Porsche 959|450|1450|3.7|315|-|a|sport
Porsche 718 Cayman GT4|420|1420|4.4|304|32|r|super
Porsche 718 Cayman; porsche cayman, porsche boxster|300|1365|5.1|275|34|r|sport
Porsche 944|163|1180|8.4|220|-|r|oldsport
Porsche Taycan Turbo S|761|2295|2.8|260|33|a|sport
Porsche Panamera Turbo|550|1995|3.8|306|33|a|sport
Porsche Cayenne Turbo|550|2175|4.1|286|34|a|suv
Porsche Macan Turbo|440|1960|4.5|270|35|a|suv
Porsche GTR*; porsche gt|500|1300|3.8|300|-|r|race
Nissan GT-R (R35); gtr, gt r, nissan gtr, nissan gt r, r35|570|1752|2.8|315|32|a|super
Nissan Skyline GT-R (R34); skyline r34, r34, nissan skyline|280|1560|4.9|250|37|a|sport
Nissan Skyline GT-R (R32); r32|280|1430|5.0|250|-|a|sport
Nissan 350Z; 350z|280|1525|5.9|250|36|r|sport
Nissan 370Z; 370z|328|1496|5.3|250|36|r|sport
Nissan Silvia S15; silvia, s15|250|1240|5.8|235|-|r|hot
Nissan 240SX; s13, 180sx, 240sx|157|1220|8.2|200|-|r|hot
Nissan Z (RZ34)|405|1590|4.5|250|35|r|sport
Toyota Supra (A80); supra, supra mk4, toyota supra 1998, a80|330|1510|5.1|250|37|r|sport
Toyota GR Supra (A90); toyota supra, supra 2020, a90|340|1495|4.3|250|34|r|sport
Toyota GR86; gt86, toyota 86, subaru brz|235|1270|6.3|226|37|r|sport
Toyota AE86; ae86, corolla ae86, trueno|130|940|8.5|195|-|r|hot
Toyota GR Yaris|261|1280|5.5|230|35|a|hot
Toyota Corolla|122|1310|10.9|180|37|f|family
Toyota Camry|206|1500|8.3|210|39|f|family
Toyota Prius|223|1545|6.8|177|38|f|family
Toyota Land Cruiser; land cruiser 300|309|2400|6.9|210|42|a|offroad
Toyota Hilux|204|2100|10.7|175|44|a|offroad
Lexus LFA|560|1480|3.7|325|33|r|super
Lexus LC 500|477|1935|4.7|270|36|r|sport
Honda Civic Type R (FL5); civic type r|329|1429|5.4|275|34|f|hot
Honda Civic|129|1275|10.9|200|37|f|family
Honda NSX (1990); acura nsx, honda nsx|274|1370|5.9|270|37|r|sport
Honda NSX (2016)|581|1776|2.9|308|32|a|super
Honda S2000|240|1260|6.2|240|36|r|sport
Honda Accord|192|1470|7.6|200|39|f|family
Mazda MX-5 (ND); mazda miata, mx5, miata|184|1100|6.5|219|36|r|sport
Mazda RX-7 (FD); rx7, mazda rx 7|255|1260|5.3|250|36|r|sport
Mazda RX-8|231|1390|6.4|235|36|r|sport
Mazda 787B*|700|830|3.1|338|-|r|race
Subaru Impreza WRX STI; subaru impreza, wrx sti|300|1505|5.2|255|36|a|hot
Mitsubishi Lancer Evolution IX; lancer evo, evo 9|280|1410|5.0|250|36|a|hot
Mitsubishi Lancer Evolution X; evo x, evo 10|295|1590|5.4|242|36|a|hot
Mitsubishi Eclipse GSX; eclipse|213|1430|6.6|230|-|a|hot
BMW M3 E30; m3 1988|200|1200|6.7|235|-|r|hot
BMW M3 (E36); m3 e36|321|1460|5.5|250|36|r|hot
BMW M3 (E46); m3 e46|343|1495|5.2|250|36|r|sport
BMW M3 (E92); m3 e92|420|1580|4.8|250|35|r|sport
BMW M3 Competition (G80); m3, bmw m3, m3 g80|510|1730|3.9|250|34|r|sport
BMW M4 Competition (G82); bmw m4, m4|510|1725|3.9|250|34|r|sport
BMW M2 (G87); bmw m2, m2|460|1725|4.3|250|34|r|sport
BMW M5 (F90); bmw m5, m5 f90|600|1855|3.4|250|34|a|sport
BMW M5 (E39); m5 e39|400|1720|5.3|250|37|r|hot
BMW M5 (E60); m5 e60|507|1755|4.7|250|36|r|sport
BMW 320i; bmw 3 series, bmw 3|184|1465|7.1|235|36|r|family
BMW i8|374|1535|4.4|250|35|a|sport
BMW X5 M; bmw x5|600|2310|3.9|250|36|a|suv
Mercedes-AMG GT R; amg gt, mercedes amg gt|585|1555|3.6|318|33|r|super
Mercedes-AMG GT Black Series|730|1540|3.2|325|31|r|super
Mercedes-AMG One*|1063|1695|2.9|352|30|a|hyper
Mercedes-Benz SLS AMG; sls amg|571|1620|3.8|317|34|r|super
Mercedes-Benz SLR McLaren|626|1693|3.8|334|35|r|super
Mercedes-Benz 300 SL Gullwing; 300 sl|215|1295|8.8|235|-|r|classic
Mercedes-AMG C 63 S; c63, c63 amg|510|1650|4.0|250|35|r|sport
Mercedes-AMG E 63 S; e63|612|1880|3.4|250|35|a|sport
Mercedes-Benz C 200; mercedes c class|204|1575|7.3|246|37|r|family
Mercedes-Benz S 500; mercedes s class|449|2015|4.9|250|37|a|family
Mercedes-AMG G 63; g wagon, g63, g class|585|2485|4.5|220|39|a|offroad
Audi R8 V10 plus; audi r8|610|1555|3.2|330|32|a|super
Audi RS6 Avant; audi rs6|600|2075|3.6|250|35|a|sport
Audi RS3; audi rs 3|400|1570|3.8|250|34|a|hot
Audi TT RS|400|1450|3.7|250|34|a|sport
Audi Quattro; audi ur quattro|200|1290|7.1|222|-|a|hot
Audi A4|204|1505|7.1|241|37|f|family
Volkswagen Golf GTI; golf gti, vw golf gti|245|1429|6.3|250|36|f|hot
Volkswagen Golf R; golf r|320|1551|4.7|250|35|a|hot
Volkswagen Golf; vw golf|150|1330|8.5|224|37|f|family
Volkswagen Beetle; vw beetle, vw kaefer|44|820|21|130|-|r|classic
Volkswagen Transporter T1; vw bus, vw van|44|1100|37|105|-|r|truck
Lotus Elise|136|860|6.5|204|36|r|sport
Lotus Exige Sport 350|350|1125|3.9|274|33|r|super
Lotus Evija*|2039|1680|2.9|350|-|a|hyper
Caterham Seven 620R|314|545|2.8|249|-|r|race
Ariel Atom 4|320|595|2.8|261|-|r|race
KTM X-Bow R|300|790|3.9|231|33|r|race
Jaguar E-Type; jaguar e type|269|1315|7.1|240|-|r|classic
Jaguar F-Type R|575|1743|3.7|300|35|a|sport
Jaguar XJ220|550|1470|3.8|341|-|r|super
Mini Cooper S; mini cooper|178|1250|6.8|235|36|f|hot
Mini (classic); old mini, austin mini|55|650|13|145|-|f|classic
Land Rover Defender; defender 110|400|2286|6.1|209|42|a|offroad
Range Rover Sport SVR; range rover|575|2310|4.5|283|38|a|suv
Bentley Continental GT|635|2244|3.7|333|36|a|sport
Rolls-Royce Phantom|571|2560|5.4|250|40|r|family
Rolls-Royce Cullinan|571|2660|5.2|250|41|a|suv
Alfa Romeo Giulia Quadrifoglio; giulia qv|510|1595|3.9|307|33|r|sport
Alfa Romeo 4C|240|920|4.5|258|33|r|sport
Alfa Romeo 33 Stradale (1967)|230|700|5.5|260|-|r|oldsport
Lancia Delta HF Integrale; delta integrale, lancia delta|210|1300|5.7|220|-|a|hot
Lancia Stratos|190|980|6.8|232|-|r|oldsport
Fiat 500|69|865|12.9|160|38|f|family
Abarth 595|145|1035|7.8|210|37|f|hot
Renault Megane RS; megane rs|300|1419|5.7|260|35|f|hot
Renault Clio|91|1090|11.8|180|38|f|family
Alpine A110|252|1098|4.5|250|34|r|sport
Peugeot 208|100|1090|9.9|188|38|f|family
Peugeot 205 GTI|130|875|7.8|206|-|f|hot
Dacia Logan; dacia|90|1080|12|180|40|f|family
Dacia Duster|130|1270|10.6|193|40|f|suv
Skoda Octavia RS|245|1445|6.7|250|36|f|hot
Ford GT (2017); ford gt|656|1521|3.0|347|32|r|hyper
Ford GT40; gt40|390|908|4.2|320|-|r|oldsport
Ford Mustang GT; mustang, ford mustang|450|1743|4.3|250|35|r|muscle
Ford Mustang Shelby GT500 (2020); shelby gt500|771|1890|3.5|290|32|r|sport
Ford Mustang 1967; shelby gt500 1967, mustang eleanor|325|1450|6.5|210|-|r|classic
Ford Focus RS|350|1524|4.7|266|34|a|hot
Ford Fiesta ST|200|1187|6.5|232|36|f|hot
Ford F-150 Raptor; ford raptor|456|2584|5.6|172|44|a|offroad
Ford F-150; f150|400|2150|6.2|172|43|a|truck
Ford Escort RS Cosworth|227|1275|5.7|237|-|a|hot
Ford Crown Victoria; police car, crown vic|250|1880|8.4|208|42|r|family
Chevrolet Corvette C8 Stingray; corvette c8, chevrolet corvette|495|1527|3.0|312|33|r|super
Chevrolet Corvette Z06 (C8); corvette z06|679|1561|2.7|314|31|r|super
Chevrolet Corvette C7 Z06|659|1598|3.0|315|31|r|super
Chevrolet Corvette C2 Stingray; corvette 1963, corvette stingray 1963|365|1400|6.0|230|-|r|classic
Chevrolet Camaro ZL1; camaro zl1|659|1760|3.5|318|32|r|sport
Chevrolet Camaro SS; chevrolet camaro|461|1670|4.0|266|34|r|muscle
Chevrolet Camaro SS (1969); camaro 1969|300|1500|6.8|200|-|r|classic
Chevrolet Impala (1964); impala 1964, lowrider|250|1650|9.5|180|-|r|classic
Dodge Challenger SRT Hellcat; dodge challenger, hellcat|717|2018|3.7|320|36|r|muscle
Dodge Challenger SRT Demon|852|1943|2.4|270|34|r|muscle
Dodge Charger SRT Hellcat; dodge charger|717|2075|3.7|328|36|r|muscle
Dodge Charger R/T (1970); dodge charger 1970, dodge charger 1969|375|1670|6.4|210|-|r|classic
Dodge Viper ACR; dodge viper|654|1539|3.4|285|29|r|super
Dodge Ram 1500; ram 1500|401|2400|6.4|180|44|a|truck
Pontiac Firebird Trans Am; firebird, trans am|223|1650|8.0|190|-|r|classic
DeLorean DMC-12; delorean|132|1233|8.8|209|-|r|classic
Cadillac Escalade|426|2650|6.1|200|43|a|suv
Hummer H1|195|3100|18|134|-|a|offroad
Jeep Wrangler Rubicon; jeep wrangler|285|2020|7.5|180|43|a|offroad
Jeep Grand Cherokee Trackhawk|717|2433|3.7|290|37|a|suv
Tesla Model S Plaid; tesla model s|1020|2162|2.1|322|32|a|sport
Tesla Model 3 Performance; tesla model 3|460|1851|3.1|262|34|a|sport
Tesla Model 3 (rear drive)|283|1760|6.1|201|36|r|family
Tesla Model Y; model y|514|1997|5.0|217|36|a|suv
Tesla Cybertruck; cybertruck|857|3104|2.7|209|39|a|suv
Tesla Roadster (2008)|292|1235|3.9|201|36|r|sport
Hyundai i30 N|280|1429|5.9|250|35|f|hot
Hyundai Ioniq 5 N|650|2235|3.4|260|35|a|hot
Kia Stinger GT|366|1834|4.9|270|36|a|hot
Volvo 240|116|1300|11.5|170|-|r|classic
Volvo XC90|250|2050|7.7|180|37|a|suv
Trabant 601; trabant|26|615|29|100|-|f|classic
Lada 2107; lada, lada 2101, lada vaz|75|1030|17|150|-|r|classic
Dacia 1300; dacia 1310|54|900|18|140|-|f|classic
Mercedes-Benz Actros*; semi truck, lorry|450|8000|22|89|-|r|truck
Mercedes-Benz Sprinter; sprinter, van|163|2200|13.5|160|45|r|truck
Kawasaki Ninja H2|231|238|2.8|299|37|r|bike
Yamaha YZF-R1; yamaha r1|200|201|3.0|299|38|r|bike
Ducati Panigale V4|215|198|2.9|300|38|r|bike
BMW S 1000 RR; s1000rr|210|197|3.1|303|38|r|bike
Harley-Davidson Fat Boy; harley davidson|94|317|5.5|180|43|r|bike
`;

export const CARS = TABLE.trim().split('\n').map((line) => {
  const [names, hp, kg, t100, top, brake, drive, kind] = line.split('|');
  const [first, others = ''] = names.split(';');
  const name = first.replace('*', '').trim();
  return { name, also: others.split(',').map((s) => s.trim()).filter(Boolean), guess: first.includes('*'), hp: +hp, kg: +kg, t100: +t100, top: +top, brake: brake === '-' ? null : +brake, drive, kind };
});

const words = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/([a-z])[- ](\d)/g, '$1$2').replace(/[^a-z0-9.]+/g, ' ').trim().split(' ').filter((w) => w && !/^(the|car|free|3d|model|low|high|poly|by|glb|obj|fbx|blend|vw|v\d)$/.test(w));
const index = CARS.flatMap((c) => [c.name, ...c.also, c.name.replace(/\(.*\)/, '')].map((n, i, all) => ({ c, w: words(n), part: i > 0 && i === all.length - 1 })));

/** The best match for what was typed, or null. exact: every word has to fit. */
export function findCar(typed) {
  const t = words(typed);
  if (!t.length) return null;
  let best = null;
  for (const { c, w, part } of index) {
    const hits = t.filter((x) => w.some((y) => y === x || (x.length > 2 && y.startsWith(x)))).length;
    if (hits < t.length) continue; // everything typed has to be in the name
    const score = (hits / w.length) * (part ? 0.95 : 1); // without its year or type it is only the likely one
    if (!best || score > best.score + 1e-9) best = { c, score };
  }
  return best?.c || null;
}
/** A car named in a file name, such as ferrari_f1_2019. All words of the car have to be there. */
export function carInName(file) {
  const t = words(file);
  let best = null;
  for (const { c, w } of index) {
    if (w.length < 2 && !(w[0]?.length > 3 && /\d/.test(w[0]))) continue;
    if (w.every((x) => t.includes(x)) && (!best || w.length > best.n)) best = { c, n: w.length };
  }
  return best?.c || null;
}

/** Seconds to 100 km/h for a grip limit A and power p (W per kg). */
function sprint(A, p, k) {
  let v = 0, t = 0;
  while (v < 27.78 && t < 60) { v += (Math.min(A, p / Math.max(v, 1)) * (1 - Math.exp(-5 * t)) - k * v * v - 0.12) * 0.01; t += 0.01; v = Math.max(v, 0); }
  return t;
}

/**
 * Driving figures for the simulation, so that it reaches 100 km/h in t100 and tops out at top.
 * car: { hp, kg, t100, top, brake, drive, kind }
 */
export function tune(car) {
  const K = KINDS[car.kind], vt = car.top / 3.6;
  let p = (car.hp * 735.5 * 0.86) / (car.kg + 75);
  // Air resistance: what holds the car at its top speed, unless a limiter does that long before.
  const air = 0.42 / (car.kg + 75) * (['truck', 'offroad'].includes(car.kind) ? 2.6 : car.kind === 'f1' ? 2.4 : 1);
  let k = Math.max(p / vt ** 3 - 0.12 / (vt * vt), 1e-6);
  const limited = k > air * 1.6;
  if (limited) k = air;
  // The start: how hard the tyres and gearbox let it pull.
  let lo = 0.5, hi = 22;
  if (sprint(hi, p, k) > car.t100) { // quicker than its power explains
    let a = p, b = p * 6;
    const air = (m) => (limited ? k : Math.max(m / vt ** 3 - 0.12 / (vt * vt), 1e-6));
    for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (sprint(hi, m, air(m)) > car.t100) a = m; else b = m; }
    p = b; k = air(p);
  }
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (sprint(m, p, k) > car.t100) lo = m; else hi = m; }
  const metres = car.brake || K.brake;
  return {
    label: car.name, pull: hi, power: p, drag: k, top: vt, brake: 27.78 ** 2 / (2 * (metres - 1.9)),
    grip: K.grip, down: K.down || 0, cg: K.cg, loose: K.loose, drive: car.drive,
    hz: K.hz, damp: K.damp, travel: K.travel, dive: (K.dive * Math.PI) / 180 / G, roll: (K.roll * Math.PI) / 180 / G,
  };
}
