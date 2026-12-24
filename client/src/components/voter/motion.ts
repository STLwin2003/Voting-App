export const fadeUpItem = {
  hidden: { opacity: 0, y: 18 },
  visible: (delay = 0) => ({
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.35,
      delay,
      ease: [0.22, 1, 0.36, 1] as const,
    },
  }),
};
