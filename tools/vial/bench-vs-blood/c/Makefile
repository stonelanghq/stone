CFLAGS ?= -O2

workloads: main.o numbers.o lists.o text.o
	$(CC) $(CFLAGS) $(LDFLAGS) -o $@ $^ -lm

%.o: %.c workloads.h
	$(CC) -std=gnu23 -Wall -Wextra $(CFLAGS) -c -o $@ $<
