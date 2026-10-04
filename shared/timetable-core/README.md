# shared/timetable-core

Shared, dependency-free core for the College Timetable System.

## Principles
1. **No I/O and no external runtime dependencies**: Pure TypeScript logic and data types.
2. **Single source of truth**: Imported by both the React app (`@core`) and Express backend.
3. **Immutability & Pure Functions**: All grid calculations, constraint evaluations, and data mappers return pure data structures.
