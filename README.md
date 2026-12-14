# Curb

Exit tokenized funds at NAV, any hour.

A tokenized money-market fund redeems once a day, inside a short weekday window.
Curb is a USDC pool on Stellar that buys fund shares at the published NAV minus a
small fee whenever the holder wants out, then redeems them with the issuer at the
next window. Lenders earn the spread. The price comes from the fund's NAV feed,
never from a thin DEX market.

Work in progress for Stellar Hacks: Full Orbit. Build notes follow.
