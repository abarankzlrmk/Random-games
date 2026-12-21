export interface CommentaryContext {
  score: number;
  maxCombo: number;
  previousPB: number;
  topScore: number;
  isNewPB: boolean;
  beatRank1: boolean;
}

const LINES = {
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
  if (ctx.beatRank1) {
    return pickNonRepeating(LINES.beatRank1);
  }
  if (ctx.isNewPB && ctx.score > 100) {
    return pickNonRepeating(LINES.newRecord);
  }
  if (
    ctx.score > 0 &&
    ((ctx.previousPB > 0 && ctx.previousPB - ctx.score > 0 && ctx.previousPB - ctx.score <= Math.max(150, ctx.previousPB * 0.1)) ||
      (ctx.topScore > 0 && ctx.topScore - ctx.score > 0 && ctx.topScore - ctx.score <= Math.max(200, ctx.topScore * 0.08)))
  ) {
    return pickNonRepeating(LINES.missedBySmallMargin);
  }
  if (ctx.score <= 220) {
    return pickNonRepeating(LINES.instantFail);
  }
  if (ctx.maxCombo >= 5) {
    return pickNonRepeating(LINES.highComboChoke);
  }
  return pickNonRepeating(LINES.solidRun);
}
