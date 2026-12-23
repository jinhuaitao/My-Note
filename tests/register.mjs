import { register } from 'node:module';

// 在动态导入 src/index.js 之前注册 .html 文本模块加载器
register('./html-loader.mjs', import.meta.url);
