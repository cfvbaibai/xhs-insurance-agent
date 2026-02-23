# Development Guidelines for XHS Insurance Agent

## Library Selection Policy

When implementing new features, **always search for existing open source libraries first** using context7. Do not implement everything from scratch unless no suitable library exists.

### Workflow

1. **Search First**: Use `resolve-library-id` to find relevant libraries for the task
2. **Get Documentation**: Use `query-docs` to retrieve up-to-date documentation and code examples
3. **Evaluate Options**: Compare available libraries for:
   - Active maintenance
   - Community adoption
   - API compatibility with project needs
   - Bundle size / performance considerations
4. **Implement Custom Code Only When**:
   - No suitable library exists
   - Existing libraries are unmaintained
   - Requirements are highly specific to this project
   - Integration overhead outweighs benefits

### Example Usage

```
# Before implementing authentication
Use context7 to find OAuth libraries for Node.js

# Before implementing date handling
Use context7 to find date-fns or dayjs documentation

# Before implementing form validation
Use context7 to find zod or yup schemas
```

## Code Quality Standards

- Prefer well-maintained open source solutions over custom implementations
- Keep dependencies up to date
- Document any deviations from this policy with clear justification
