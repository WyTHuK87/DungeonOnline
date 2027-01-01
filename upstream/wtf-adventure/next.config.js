/** @type {import('next').NextConfig} */
const path = require('path');

const nextConfig = {
  output: 'export',
  basePath: '/DungeonOnline',
  assetPrefix: '/DungeonOnline/',
  trailingSlash: true,
  images: { unoptimized: true },
  sassOptions: {
    includePaths: [path.join(__dirname, 'app/styles')],
  },
};

module.exports = nextConfig;
