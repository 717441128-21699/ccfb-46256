// 马匹、骑手、场地的静态数据（几种编出来的马种/骑手类型/草场）

import type { FieldDef, HorseBreed, RiderType } from './types';

/**
 * 四种马，各有偏向：
 * - 伊犁马：均衡的草原马
 * - 焉耆马：体重大、擅挤撞，但转弯笨
 * - 哈萨克马：轻、灵活、加速快，挤撞吃亏
 * - 阿尔泰马：速度快、体力好，转向一般
 */
export const HORSE_BREEDS: HorseBreed[] = [
  {
    id: 'ili',
    name: '伊犁马',
    weight: 420,
    topSpeed: 15.5,
    accel: 4.2,
    agility: 1.0,
    minTurnRadius: 3.2,
    stamina: 100,
    coat: 0x8a5a2b,
    mane: 0x3d2716,
    desc: '草原上的全能马，速度、力量、灵活都不偏科，新手最稳。'
  },
  {
    id: 'yanqi',
    name: '焉耆重马',
    weight: 510,
    topSpeed: 13.8,
    accel: 3.4,
    agility: 0.78,
    minTurnRadius: 4.6,
    stamina: 110,
    coat: 0x5d4432,
    mane: 0x241a12,
    desc: '体重压人，侧面一挤能把小马顶开；缺点是弯大、起步慢。'
  },
  {
    id: 'kazakh',
    name: '哈萨克轻骑',
    weight: 355,
    topSpeed: 15.0,
    accel: 5.0,
    agility: 1.28,
    minTurnRadius: 2.5,
    stamina: 90,
    coat: 0xc9a36b,
    mane: 0x6b4f2a,
    desc: '身轻腿快、急弯小，钻缝抢羊利索；跟重马硬碰硬会被弹开。'
  },
  {
    id: 'altai',
    name: '阿尔泰快马',
    weight: 400,
    topSpeed: 17.2,
    accel: 4.6,
    agility: 0.92,
    minTurnRadius: 3.8,
    stamina: 118,
    coat: 0x3f3a36,
    mane: 0x171412,
    desc: '全场最快、耐力最足，适合夹着羊长途冲刺；急弯半径偏大。'
  }
];

/**
 * 三种骑手：
 * - 老把式：抓羊快、传球稳
 * - 冲撞手：勇猛，擅挤撞围堵
 * - 快腿少年：灵活，传球快
 */
export const RIDER_TYPES: RiderType[] = [
  {
    id: 'veteran',
    name: '老把式',
    speedMul: 1.0,
    agilityMul: 1.0,
    pickupTimeMul: 0.72,
    passSpeedMul: 1.12,
    aggression: 0.62,
    color: 0xd9b36c,
    desc: '马背半辈子，弯腰抓羊又快又稳，传球又远又准。'
  },
  {
    id: 'bruiser',
    name: '冲撞手',
    speedMul: 0.97,
    agilityMul: 0.95,
    pickupTimeMul: 1.0,
    passSpeedMul: 0.95,
    aggression: 0.95,
    color: 0xb5503c,
    desc: '专往人堆里扎，封路挤马是一把好手，抢羊全靠身板。'
  },
  {
    id: 'scout',
    name: '快腿少年',
    speedMul: 1.05,
    agilityMul: 1.12,
    pickupTimeMul: 0.9,
    passSpeedMul: 1.05,
    aggression: 0.5,
    color: 0x4f8f6b,
    desc: '反应快、马控得灵，绕开堵截找空当接队友的传球。'
  }
];

/** 三块草场，尺寸不同，战术空间不同 */
export const FIELDS: FieldDef[] = [
  {
    id: 'riverflat',
    name: '河滩草场',
    width: 170,
    height: 105,
    goalRadius: 8.5,
    ground: 0x7ba05b,
    groundDark: 0x688a4c,
    desc: '标准大赛草场，宽敞，适合长传和边路冲刺。'
  },
  {
    id: 'valley',
    name: '山谷牧场',
    width: 140,
    height: 95,
    goalRadius: 8,
    ground: 0x86a865,
    groundDark: 0x718f52,
    desc: '场地窄小，人挤人，挤撞和围堵比速度更管用。'
  },
  {
    id: 'highland',
    name: '高原大营',
    width: 200,
    height: 120,
    goalRadius: 9,
    ground: 0x6f9a55,
    groundDark: 0x5d8247,
    desc: '又大又开阔，快马耐力优势明显，传球路线选择多。'
  }
];

export const getHorse = (id: string): HorseBreed =>
  HORSE_BREEDS.find((h) => h.id === id) ?? HORSE_BREEDS[0];

export const getRiderType = (id: string): RiderType =>
  RIDER_TYPES.find((r) => r.id === id) ?? RIDER_TYPES[0];

export const getField = (id: string): FieldDef =>
  FIELDS.find((f) => f.id === id) ?? FIELDS[0];
