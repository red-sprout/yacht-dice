# Repository instructions

- Commit and push changes directly to `main`.
- Use the setup and verification commands in `README.md`.
- Keep rules and scoring independent of training packages so they run on both
  macOS and Linux with the base environment.
- Keep MLX in the optional Apple silicon training environment. Keep generated
  checkpoints under `artifacts/`.
