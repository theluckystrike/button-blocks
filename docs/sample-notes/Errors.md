# Safe by default

A link button with a javascript scheme does not open.

```button
name Bad link
type link
action javascript:alert(1)
color red
```
^button-bad

A block with a missing type shows an error and the note stays readable.

```button
name Broken
action nothing
```

A replace range that would cover the button is refused.

```button
name Replace too much
type append text
action new text
replace [1, 20]
```
^button-wide
