import { getCurrentLang, type Lang } from '../i18n/translations';

export interface CommentaryContext {
  score: number;
  maxCombo: number;
  previousPB: number;
  topScore: number;
  isNewPB: boolean;
  beatRank1: boolean;
  lang?: Lang;
}

const RECENT_STORAGE_KEY = 'anlik_arcade_recent_commentary_v1';
const MAX_RECENT_HISTORY = 12;

const LINES: Record<Lang, Record<string, string[]>> = {
  tr: {
    beatRank1: [
      'Liderlik koltuğu artık senin! Rakiplerin şu an ses çıkaramıyor.',
      'Zirve el değiştirdi. Bu refleksler gerçekten şaka değil.',
      'Yeni #1 sensin! Biraz nefes al, taht soğumadan gitmez.',
      'Tarih yazıldı. Zirvedeki manzaranın tadını çıkar.',
      'Şampiyon belli oldu. Eski lider muhtemelen yeni el açtı bile.',
      'Bir numara olmak bu kadar mı kolaydı? Tebrikler!',
      'Tahtın yeni sahibi sensin. Klavyeye saygılar.',
      'Herkesi geride bıraktın. Bu tempoya kimse yetişemez.',
      'Zirve resmen senin imzanı taşıyor artık.',
      'Efsanevi bir el! Listeye bakmaya bile doyamazsın.',
      'Rakiplerin ekran başında şaşkın. Birincilik tertemiz.',
      'Altın taç takıldı. Artık hedef tahtası sensin!',
      'Tam anlamıyla ustalık eseri. Yeni #1 hayırlı olsun.',
      'Sınırları zorladın ve en tepeye oturdun.',
      'Bu skoru kırmak için rakiplerin çok mesai yapması gerekecek.',
      'Birinci sırayı söke söke aldın. Helal olsun!',
    ],
    newRecord: [
      'Yeni kişisel rekor! Bir sonraki elde zirve çok yakın.',
      'Kendi kendini geçtin, gerçek gelişim dediğin budur.',
      'Rekor kırıldı! Bu hızla #1 uzun süre kaçamaz.',
      'İşte böyle! Parmakların sonunda tam kıvamına geldi.',
      'Eski rekorun tarihe karıştı. Sıradaki hedef daha büyük!',
      'Sınırını bir tık daha yukarı taşıdın. Devam!',
      'Mükemmel ilerleme! Rekor tablosu güncellendi.',
      'Her denemede daha keskin oluyorsun. Tertemiz skor!',
      'Bu el başka bir seviyedeydi. Kişisel en iyin yenilendi!',
      'Zirveye bir adım daha yaklaştın. Sadece odaklan.',
      'Eski halin bunu görse alkışlardı.',
      'Isınma bitti, asıl oyun şimdi başlıyor galiba!',
      'Ritmi buldun, rekoru kaptın. Durmak yok!',
      'Kişisel rekor tazelendi. Bir sonraki turda gözünü tepeye dik.',
      'Refleksler tavan yaptı. Daha iyisini de yaparsın!',
      'Yeni en iyi skor cepte! Bir el daha atıp şansını zorla.',
    ],
    missedBySmallMargin: [
      'Kıl payı kaçırdın rekoru… ekranı kırmadan tekrar dene!',
      'Şaka gibi! Tek bir dokunuş daha olsa rekor sendeydi.',
      'Tam sınırda bitti. Bu el intikam garantili.',
      'Az kalsın oluyordu! Derin nefes al ve hemen geri dön.',
      'Mikron farkla kaçtı. Gerçekten çok acı.',
      'Rekorun kapısından döndün. Kapıyı bu sefer kır!',
      'Bir anlık göz kırpma her şeye mal oldu.',
      'Neredeyse olmuştu ya! Hemen bir el daha.',
      'Bunu saymıyoruz, o kadar yakındın ki!',
      'Zirve seni çağırdı ama son anda vazgeçtin galiba.',
      'Bu kadar yaklaşmışken bırakılmaz. Hadi bir daha!',
      'Stres son saniyede devreye girdi. Bir tık sakin!',
      'Eski rekorun derin bir oh çekti. Çok ucuz kurtuldu.',
      'Tek milisaniye… cidden tek milisaniye!',
      'Kalp atışları hızlandı değil mi? Aynı heyecanla devam.',
      'Şansı bu sefer zorladın, bir dahakine kesin senin.',
    ],
    instantFail: [
      'Daha başlamadan bitti, ısınma turu sayalım mı?',
      'Reflekslerin hâlâ uykuda galiba. Bir kahve?',
      'Rekor değil ama en hızlı elenme adayısın.',
      'Parmak kaydı değil mi? Hep öyle olur zaten.',
      'Bu turu hiç yaşanmamış sayıyoruz. Hadi bir daha!',
      'Gözünü açıp kapayana kadar bitti valla.',
      'Oyun "merhaba" diyemeden "hoşça kal" dedi.',
      'Klavye/ekran suçlu, kabul ettik. Şimdi tekrar!',
      'Böyle hızlı kaybetmek de ayrı bir yetenek tabii.',
      'Test sürüşü tamamlandı. Şimdi gerçekten oyna!',
      'Acemi şansı bile uğramadı bu sefer.',
      'Heyecan yaptıysan normal, ilk el hep böyledir.',
      'Sanki bilerek bırakmışsın gibi… değil mi?',
      'İki saniyelik macera. Yenisi gelsin!',
      'Refleks motoru henüz soğuk, biraz daha bas!',
      'Hızlı elendin ama en azından vakit kaybetmedin.',
      'Zamanlama bu sefer biraz tatildeymiş.',
      'Bu skoru kimseye söylemiyoruz, aramızda.',
    ],
    highComboChoke: [
      'Efsane kombo gidiyordu, nazar değdi valla!',
      'O kadar ritim tutturup tam orada mı? Acı verici.',
      'Fever modu şahaneydi, son saniye stresi vurdu.',
      'Kalp atışın ekrana yansıdı resmen. Bir tık sakin!',
      'Seri yanıyordu ama bir anlık dalgınlık söndürdü.',
      'Tam akışa girmiştin ki oyun araya girdi.',
      'O komboyla dağları devirirdin, ufak bir sürçme oldu.',
      'Mükemmel tempo, talihsiz final. Tekrar dene!',
      'Zihnin bir an geleceğe gitti, parmakların geride kaldı.',
      'Büyük oynadın, büyük heyecan yaşattın.',
      'O seri bir daha gelir, hatta daha uzunu gelir!',
      'Adrenalin tavan yapınca el titrer, gayet normal.',
      'Ritim harikaydı ama son nota biraz kaçtı.',
      'Neredeyse rekorluk bir kombo zinciriydi.',
      'Bu seriyi yakalayan bir sonraki elde zirveyi de yakalar.',
      'Güzel aktı, güzel bitti. Şimdi üstüne koyma zamanı!',
    ],
    solidRun: [
      'Fena değil ama zirvedekiler hâlâ gülümsüyor.',
      'Ritmi yakaladın, şimdi sadece gözünü kırpma.',
      'İyi deneme! Bir dahaki elde daha net bas.',
      'Potansiyel var ama rekor için biraz daha cesaret.',
      'Tam kıvamına geliyordun, Space tuşu seni çağırıyor.',
      'Güzel tempo, sadece biraz daha soğukkanlılık.',
      'Ortalamanın üstü ama sen daha iyisini yapabilirsin.',
      'Bırakmak için fazla iyisin. Bir el daha!',
      'Zamanlama fena değil, son vuruşu temizle.',
      'Skor tabelası seni bekliyor, biraz daha zorla.',
      'Hafif ısındın, şimdi asıl şov başlasın.',
      'Bir tık erken, bir tık geç… doğru anı hissediyorsun!',
      'Eller alıştı, beyin hazır. Şimdi rekor vakti.',
      'Böyle oynarsan liderlik listesi yakında sallanır.',
      'Rahat bir eldi, şimdi hızı biraz hissedelim.',
      'Her el biraz daha iyi. İnat etmeye devam!',
      'Bunun rövanşı hemen alınmalı.',
      'Taktik güzel, uygulama azıcık şanssız.',
    ],
  },
  en: {
    beatRank1: [
      'New #1! Somebody check on the former leader.',
      'Throne claimed. Those reflexes are borderline unfair.',
      'Top of the board. Maybe go touch some grass now?',
      'History made. Enjoy the view from #1.',
      'Undisputed champion. Your rivals are staring in disbelief.',
      'Making #1 look way too easy. Respect!',
      'The crown is officially yours now. Stay sharp.',
      'Total domination. Everyone else is playing for second.',
      'That run belongs in the arcade hall of fame.',
      'Unbelievable timing. The top spot has a new name.',
      'Rivals are already hitting retry to catch you.',
      'Heavy lies the crown — try to hold onto it!',
      'A masterclass in precision. Welcome to #1.',
      'Pure focus, zero hesitation. Top of the leaderboard!',
      'Good luck to anyone trying to top that score.',
      'You didn’t just beat #1, you took the whole lobby.',
    ],
    newRecord: [
      'New personal best! #1 is sweating now.',
      'You just beat your old self. Clean run.',
      'Record broken! Keep that rhythm rolling.',
      'Now your fingers are finally awake.',
      'Old record deleted. Aim even higher next round!',
      'Steady climb! Your new best is locked in.',
      'Sharp timing and a shiny new personal record.',
      'That looked effortless. Bigger numbers ahead!',
      'One step closer to the crown. Stay locked in.',
      'Your past self would be jealous of that run.',
      'Warm-up is over — now you’re cooking!',
      'Crisp run! The leaderboard just got nervous.',
      'New PB secured. Can you beat it back-to-back?',
      'Flow state unlocked. Keep pushing the pace.',
      'Solid upgrade on your best score. Nice work!',
      'Progress looks good on you. Run it back!',
    ],
    missedBySmallMargin: [
      'Missed your record by a hair… deep breath, run it back.',
      'One more tap and that record was yours. Brutal.',
      'Painfully close. Revenge round starts now.',
      'Right on the edge. You definitely have that in you.',
      'Lost by a literal pixel. That one stings.',
      'So close you could practically taste the record.',
      'One tiny blink cost you the whole run.',
      'Heartbreaker! Instant rematch is mandatory.',
      'Your old record just breathed a massive sigh of relief.',
      'A millisecond away from glory.',
      'You can’t stop now after getting that close.',
      'Nerves kicked in right at the finish line.',
      'That barely counted as a miss. Go again!',
      'So close it hurts. Time to finish the job.',
      'Heartbeat spiked at the exact wrong moment.',
      'Half a second calmer and that’s a new best.',
    ],
    instantFail: [
      'That ended fast. Let’s call it a warm-up?',
      'Reflexes still buffering. Coffee might help.',
      'Not a record, but definitely a speedrun to Game Over.',
      'Slip of the finger, right? Classic.',
      'Let’s pretend that round never happened. Go again!',
      'Blinked and missed the whole game.',
      'Over before the soundtrack even warmed up.',
      'Blame the screen/keyboard. Now redeem yourself!',
      'Bold strategy ending that early.',
      'Calibration round complete. Play for real now!',
      'Blink-and-you-miss-it energy.',
      'First-round jitters? Totally normal.',
      'At least you didn’t waste any time.',
      'We’ll keep that score strictly between us.',
      'Did the button even finish clicking back up?',
      'A two-second rollercoaster. Queue the next one!',
      'Timing took a short vacation on that one.',
      'Reflex engine still cold. Rev it up!',
    ],
    highComboChoke: [
      'That combo was unreal… until it wasn’t.',
      'All that rhythm, lost right there? That hurts.',
      'Peak fever mode, then nerves kicked in.',
      'Could practically hear your heartbeat. One tap calmer!',
      'You were on fire until one tiny slip ruined the vibe.',
      'So smooth, so fast, such a tragic ending.',
      'That streak deserved a trophy. Run it back!',
      'Insane tempo, unlucky final tap.',
      'Your brain skipped ahead half a second.',
      'Big streak, big drama. Go top it!',
      'Adrenaline took the wheel right at the end.',
      'The groove was immaculate. Just one beat off.',
      'Nearly a legendary combo chain.',
      'Anyone pulling streaks like that will own #1 soon.',
      'High risk, high adrenaline. Respect the run.',
      'Hands got shaky right as things heated up!',
    ],
    solidRun: [
      'Solid run, but the top of the board is still laughing.',
      'You’ve got the timing — now don’t blink.',
      'Nice try! Lock in and hit it cleaner next run.',
      'Good pace, just needs one more bold streak.',
      'Right in the groove. Spacebar is calling your name.',
      'Decent score, plenty of room to push higher.',
      'Too good to stop here. One more run!',
      'Getting warmer. Keep those eyes glued to the center.',
      'Clean rhythm — now dial in the clutch taps.',
      'Not bad at all. Next round could be the big one.',
      'You felt the speed that time. Now own it.',
      'Good warmup pace. Turn it up a notch!',
      'Consistency is building. Push for the combo.',
      'Respectable effort. Rematch?',
      'Right on the edge of a breakout run.',
      'A hair faster, a hair sharper — you’ve got this.',
      'Steady hands, quick taps. Keep grinding.',
      'Good energy. Take another swing at the board!',
    ],
  },
};

let memoryRecent: string[] = loadRecent();

function loadRecent(): string[] {
  try {
    const raw = sessionStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveRecent(list: string[]): void {
  memoryRecent = list;
  try {
    sessionStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

function pickNonRepeating(pool: string[]): string {
  const lastShown = memoryRecent.length > 0 ? memoryRecent[memoryRecent.length - 1] : null;
  let candidates = pool.filter((line) => !memoryRecent.includes(line));
  if (candidates.length === 0) {
    // Fallback: strictly avoid repeating the immediately preceding message
    candidates = pool.filter((line) => line !== lastShown);
  }
  const list = candidates.length > 0 ? candidates : pool;
  const choice = list[Math.floor(Math.random() * list.length)];
  const next = [...memoryRecent.filter((l) => l !== choice), choice];
  if (next.length > MAX_RECENT_HISTORY) {
    next.splice(0, next.length - MAX_RECENT_HISTORY);
  }
  saveRecent(next);
  return choice;
}

export function getGameOverCommentary(ctx: CommentaryContext): string {
  const lang = ctx.lang ?? getCurrentLang();
  const pools = LINES[lang];

  if (ctx.beatRank1) {
    return pickNonRepeating(pools.beatRank1);
  }
  if (ctx.isNewPB && ctx.score > 100) {
    return pickNonRepeating(pools.newRecord);
  }
  if (
    ctx.score > 0 &&
    ((ctx.previousPB > 0 &&
      ctx.previousPB - ctx.score > 0 &&
      ctx.previousPB - ctx.score <= Math.max(150, ctx.previousPB * 0.1)) ||
      (ctx.topScore > 0 &&
        ctx.topScore - ctx.score > 0 &&
        ctx.topScore - ctx.score <= Math.max(200, ctx.topScore * 0.08)))
  ) {
    return pickNonRepeating(pools.missedBySmallMargin);
  }
  if (ctx.score <= 220) {
    return pickNonRepeating(pools.instantFail);
  }
  if (ctx.maxCombo >= 5) {
    return pickNonRepeating(pools.highComboChoke);
  }
  return pickNonRepeating(pools.solidRun);
}
