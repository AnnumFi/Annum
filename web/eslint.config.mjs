import next from "eslint-config-next/core-web-vitals";

const config = [
  { ignores: [".next/**", "node_modules/**", "next-env.d.ts"] },
  ...next,
  {
    rules: {
      // the four photographs are plain files in public/ so they can be swapped by name
      "@next/next/no-img-element": "off",
    },
  },
];

export default config;
