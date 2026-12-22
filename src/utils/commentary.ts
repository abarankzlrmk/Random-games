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

const LINES: Record<Lang, Record<string, string[]>> = {
  tr: {
    beatRank1: [
      'Liderlik koltuğu artık senin! Rakiplerin ağlıyor şu an.',
      'Zirve el değiştirdi. Bu refleksler şaka değil.',
      'Yeni #1 sensin! Telefonu bırakıp biraz hava mı alsan?',
      'Tarih yazıldı. Taht senin, keyfini çıkar.',
    ],
    newRecord: [
      'Yeni kişisel rekor! Bir sonraki elde zirve garanti.',
      'Kendi kendini geçtin, gelişim dediğin budur.',
      'Rekor kırıldı! Bu hızla #1 çok uzak değil.',
      'İşte böyle! Parmakların sonunda ısınmaya başladı.',
    ],
    missedBySmallMargin: [
      'Kıl payı kaçırdın rekoru… ekranı kırmadan tekrar dene!',
      'Şaka gibi! Bir tek dokunuş daha olsa rekor sendeydi.',
      'Tam sınırda bitti. Bu el öfke patlaması garantili.',
      'Az kalsın oluyordu! İntikam eli başlasın.',
    ],
    instantFail: [
      'Daha başlamadan bitti, ısınma turu sayalım mı?',
      'Reflekslerin hâlâ uykuda galiba. Bir kahve?',
      'Rekor değil ama en hızlı elenme adayısın.',
      'Parmak kaydı değil mi? Hep öyle olur zaten.',
      'Bu turu hiç yaşanmamış sayıyoruz. Hadi bir daha!',
    ],
    highComboChoke: [
      'Efsane kombo gidiyordu, nazar değdi valla!',
      'O kadar ritim tutturup tam orada mı? Acı verici.',
      'Fever modu güzeldi, son saniye stresi vurdu.',
      'Kalp atışın ekrana yansıdı resmen. Bir tık sakin!',
    ],
    solidRun: [
      'Fena değil ama zirvedekiler hâlâ gülümsüyor.',
      'Ritmi yakaladın, şimdi sadece gözünü kırpma.',
      'İyi deneme! Bir dahaki elde daha sert bas.',
      'Potansiyel var ama rekor için biraz daha cesaret.',
      'Tam kıvamına geliyordun, Space tuşu seni çağırıyor.',
    ],
  },
  en: {
    beatRank1: [
      'New #1! Somebody check on the former leader.',
      'Throne claimed. Those reflexes are borderline unfair.',
      'Top of the board. Maybe go touch some grass now?',
      'History made. Enjoy the view from #1.',
    ],
    newRecord: [
      'New personal best! #1 is sweating now.',
      'You just beat your old self. Clean run.',
      'Record broken! Keep that rhythm rolling.',
      'Now your fingers are finally awake.',
    ],
    missedBySmallMargin: [
      'Missed your record by a hair… deep breath, run it back.',
      'One more tap and that record was yours. Brutal.',
      'Painfully close. Revenge round starts now.',
      'Right on the edge. You definitely have that in you.',
    ],
    instantFail: [
      'That ended fast. Let’s call it a warm-up?',
      'Reflexes still buffering. Coffee might help.',
      'Not a record, but definitely a speedrun to Game Over.',
      'Slip of the finger, right? Classic.',
      'Let’s pretend that round never happened. Go again!',
    ],
    highComboChoke: [
      'That combo was unreal… until it wasn’t.',
      'All that rhythm, lost right there? That hurts.',
      'Peak fever mode, then nerves kicked in.',
      'Could practically hear your heartbeat. One tap calmer!',
    ],
    solidRun: [
      'Solid run, but the top of the board is still laughing.',
      'You’ve got the timing — now don’t blink.',
      'Nice try! Lock in and hit it cleaner next run.',
      'Good pace, just needs one more bold streak.',
      'Right in the groove. Spacebar is calling your name.',
    ],
  },
};

const recentLines: string[] = [];

function pickNonRepeating(pool: string[]): string {
  const candidates = pool.filter((line) => !recentLines.includes(line));
  const list = candidates.length > 0 ? candidates : pool;
  const choice = list[Math.floor(Math.random() * list.length)];
  recentLines.push(choice);
  if (recentLines.length > 5) {
    recentLines.shift();
  }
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
