# Contributing

The most useful report is a wrong finding: something diffbroom removed or flagged that it should have kept. Please open an issue with the line of code.

To change the code:

1. Fork the repository and create a branch.
2. Make the change and add a test for it. `npm test` needs Node 22 or later and installs nothing.
3. Open a pull request.

Two rules keep the tool trustworthy:

- **No dependencies and no network access.**
- **When in doubt, do not delete.** A finding is `safe` only if removing it cannot change what the program does or lose a reason someone wrote down.
