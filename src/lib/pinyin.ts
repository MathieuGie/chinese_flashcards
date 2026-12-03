import { customPinyin, pinyin as toPinyin } from "pinyin-pro";

// pinyin-pro is very good, but structural particles (得/地 → de) and a few
// neutral tones trip it up. These overrides fix the common cases.
customPinyin({
  勺子: "sháo zi",
  饺子: "jiǎo zi",
  告诉: "gào su",
  东西: "dōng xi",
  凑合: "còu he",
  杆儿: "gānr",
  果子: "guǒ zi",
  村子: "cūn zi",
  意思: "yì si",
  逼得: "bī de",
  们得马上: "men děi mǎ shàng",
  无故地: "wú gù de",
  及待地: "jí dài de",
  哭得: "kū de",
  过得: "guò de",
  弄得: "nòng de",
  写得: "xiě de",
  搞得: "gǎo de",
  看得: "kàn de",
  慌张地: "huāng zhāng de",
  张张地: "zhāng zhāng de",
  礼貌地: "lǐ mào de",
  愤怒地: "fèn nù de",
  怪不得: "guài bu de",
  末得去: "mò děi qù",
  哨子: "shào zi",
  只招: "zhǐ zhāo",
  学得更好: "xué de gèng hǎo",
  着急地: "zháo jí de",
  急得不得了: "jí de bù dé liǎo",
  就得决定: "jiù děi jué dìng",
  你得自己: "nǐ děi zì jǐ",
  一句话: "yí jù huà",
  都自称: "dōu zì chēng",
  箱子: "xiāng zi",
  面糊: "miàn hú",
  卷成: "juǎn chéng",
  只差: "zhǐ chà",
  只有: "zhǐ yǒu",
  得很: "de hěn",
  得非常: "de fēi cháng",
  得太: "de tài",
  得真: "de zhēn",
  得特别: "de tè bié",
  得出奇: "de chū qí",
  得好: "de hǎo",
  得快: "de kuài",
  得慢: "de màn",
  得动: "de dòng",
  得雍: "de yōng",
  地安静: "de ān jìng",
  地冷: "de lěng",
  地宣誓: "de xuān shì",
  地清理: "de qīng lǐ",
  地说: "de shuō",
  地看着: "de kàn zhe",
  地笑: "de xiào",
  地走: "de zǒu",
  地回答: "de huí dá",
  地点头: "de diǎn tóu",
});

export function sentencePinyin(text: string) {
  return toPinyin(text)
    .replace(/\s+([，。！？、；：”’）》,.!?;:)])/g, "$1")
    .replace(/([“‘（《(])\s+/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function wordPinyin(text: string) {
  return toPinyin(text);
}
