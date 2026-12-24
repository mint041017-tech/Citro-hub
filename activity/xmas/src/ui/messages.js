// 底部提示的文案
import { MAX_CARDS } from '../scene/layout.js';

export const MESSAGES = {
  loading: '正在唤醒摄像头和手势模型',
  ready: '对着镜头伸出一只手',
  insecure: '手势需要通过 HTTPS 打开',
  denied: '没有摄像头权限，可以在地址栏旁打开',
  missing: '没有找到摄像头',
  model: '手势模型没加载出来，稍后再试',
  unreadable: '这个文件读不出来，换一个试试',
  tooLarge: '视频太大了，挑一段短一点的',
  full: `最多挂 ${MAX_CARDS} 张`,
  music: '换上了你的音乐',
  musicBlocked: '音乐换好了，在「声音」里打开音乐',
  musicDefault: '换回了八音盒',
  clean: '界面已隐藏，按 H 或把指针移到右下角恢复',
  cleanTouch: '界面已隐藏，点右下角恢复',
  musicUnreadable: '这首音乐放不了，换一首试试',
  musicFormat: '音乐只支持 MP3、M4A、AAC、WAV',
  added: (count) => `挂上了 ${count} 张`,
};
