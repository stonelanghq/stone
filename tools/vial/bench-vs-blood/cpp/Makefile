CXXFLAGS ?= -O2

workloads: main.o numbers.o lists.o text.o
	$(CXX) $(CXXFLAGS) $(LDFLAGS) -o $@ $^

%.o: %.cpp workloads.hpp
	$(CXX) -std=c++23 -Wall -Wextra $(CXXFLAGS) -c -o $@ $<
